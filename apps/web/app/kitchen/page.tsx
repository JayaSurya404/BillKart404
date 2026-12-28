"use client";
import { useEffect, useRef, useState } from "react";

import { Volume2, VolumeX, ChefHat } from "lucide-react";
import { Workspace } from "../workspace";
import "./kitchen.css";
import { retryDelay } from "./retry";
import { subscribe } from "../live";

const steps = {
  paid: "preparing",
  preparing: "ready",
  ready: "collected",
} as const;
const titles = { paid: "New orders", preparing: "Preparing", ready: "Ready" };
const labels = {
  paid: "Start preparing",
  preparing: "Mark ready",
  ready: "Mark collected",
};
type Ticket = {
  payment: "cash" | "test_upi" | "test_card" | "external_upi" | "external_card";
  reference: string;
  parcel: boolean;
  counter: string | null;
  token: number;
  stage: keyof typeof steps;
  day: string;
  received: string;
  items: { name: string; category: string; quantity: number }[];
};
type Pages = Record<Ticket["stage"], number>;
type Board = {
  size: number;
  lanes: Record<Ticket["stage"], { page: number; total: number }>;
  cursor: number;
  paid_count: number;
  shop: string;
  role: string;
  orders: Ticket[];
};
async function api(action: string, body?: object, pages?: Pages) {
  const id = new URLSearchParams(location.search).get("shop") ?? "";
  const r = await fetch(
    "/merchant?action=" +
      action +
      "&shop=" +
      encodeURIComponent(id) +
      (pages
        ? "&" +
          new URLSearchParams(
            Object.entries(pages).map(([k, v]) => [k, String(v)]),
          ).toString()
        : ""),
    {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(body ? 15000 : 75000),
    },
  );
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
function beep(ctx: AudioContext) {
  const tone = ctx.createOscillator(),
    gain = ctx.createGain();
  // Give the phone audio output time to wake before the sustained note.
  const start = ctx.currentTime + 0.08;
  tone.frequency.value = 880;
  gain.gain.setValueAtTime(0.001, start);
  gain.gain.exponentialRampToValueAtTime(0.3, start + 0.03);
  gain.gain.setValueAtTime(0.3, start + 0.55);
  gain.gain.exponentialRampToValueAtTime(0.001, start + 0.85);
  tone.connect(gain).connect(ctx.destination);
  tone.start(start);
  tone.stop(start + 0.86);
}
export default function Kitchen() {
  const [board, setBoard] = useState<Board>();
  const [live, setLive] = useState(false);
  const [sound, setSound] = useState(false);
  const [soundWarning, warn] = useState("");
  const [fresh, setFresh] = useState(false);
  const pages = useRef<Pages>({ paid: 0, preparing: 0, ready: 0 });
  const revision = useRef(0);
  const [message, notice] = useState("Loading orders…");
  const [busy, setBusy] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  function stopSound(reason: string) {
    const ctx = audio.current;
    audio.current = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
    setSound(false);
    warn(reason);
  }
  const reload = useRef<() => void>(() => {});
  const revoke = useRef<() => void>(() => {});
  const writing = useRef(false);
  useEffect(() => {
    let active = true,
      running = false,
      again = false;
    let previous: Pick<Board, "cursor" | "paid_count"> | undefined;
    let alertUntil = 0;
    let paidNotice = "";
    let connected = false;
    let stop: (() => void) | undefined;
    let timer: number | undefined;
    let failures = 0;
    let waiting = false;
    function schedule(delay: number) {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        waiting = false;
        void read();
      }, delay);
    }
    function disconnect() {
      stop?.();
      stop = undefined;
      connected = false;
      setLive(false);
    }
    function offline() {
      revision.current++;
      clearTimeout(timer);
      waiting = again = false;
      disconnect();
      setFresh(false);
      notice("Connection lost. Waiting for the latest orders…");
    }
    function deny() {
      revision.current++;
      disconnect();
      previous = undefined;
      alertUntil = 0;
      again = false;
      setFresh(false);
      setBoard(undefined);
      notice("Access denied. Check your sign-in and shop role.");
      schedule(15000);
    }
    function wake() {
      if (!waiting) void read();
    }
    function visible() {
      if (!document.hidden) wake();
    }
    async function read() {
      if (!active || !navigator.onLine || writing.current) return;
      clearTimeout(timer);
      waiting = false;
      if (running) {
        again = true;
        return;
      }
      running = true;
      const version = revision.current;
      try {
        const next: Board = await api("kitchen", undefined, pages.current);
        if (!active || version !== revision.current) return;
        if (previous && next.cursor < previous.cursor) throw Error("stale");
        failures = 0;
        stop ??= subscribe(
          () => api("socket", {}),
          wake,
          (value) => {
            setLive(value);
            const lost = connected && !value;
            connected = value;
            if (lost) wake();
          },
          deny,
        );
        pages.current = {
          paid: next.lanes.paid.page,
          preparing: next.lanes.preparing.page,
          ready: next.lanes.ready.page,
        };
        setFresh(true);
        const count = previous ? next.paid_count - previous.paid_count : 0;
        if (count > 0 && audio.current?.state === "running") {
          try {
            beep(audio.current);
          } catch {
            stopSound("Sound unavailable. Check your browser settings.");
          }
        }
        if (count > 0) {
          paidNotice = count + " new paid order" + (count === 1 ? "" : "s");
          alertUntil = Date.now() + 10000;
        }
        notice(Date.now() < alertUntil ? paidNotice : "");
        previous = { cursor: next.cursor, paid_count: next.paid_count };
        setBoard(next);
      } catch (e) {
        if (!active || version !== revision.current) return;
        setFresh(false);
        if (e instanceof Error && ["401", "403"].includes(e.message)) {
          deny();
          return;
        }
        // Socket bursts must not defeat backoff during an outage.
        again = false;
        waiting = true;
        schedule(retryDelay(e, failures++));
        notice("Queue refresh failed. Orders may be out of date. Retrying…");
      } finally {
        running = false;
        if (again) {
          again = false;
          void read();
        } else if (active && version === revision.current && !waiting) {
          schedule(15000);
        }
      }
    }
    revoke.current = deny;
    reload.current = read;
    if (navigator.onLine) void read();
    else offline();
    window.addEventListener("online", read);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      stop?.();
      clearTimeout(timer);
      window.removeEventListener("online", read);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", visible);
      void audio.current?.close();
      audio.current = null;
    };
  }, []);
  async function advance(order: Ticket) {
    if (!fresh || writing.current || !navigator.onLine) return;
    let denied = false;
    writing.current = true;
    revision.current++;
    setFresh(false);
    setBusy(true);
    try {
      await api("kitchen", {
        reference: order.reference,
        stage: steps[order.stage],
      });
    } catch (e) {
      if (e instanceof Error && ["401", "403"].includes(e.message)) {
        denied = true;
        revoke.current();
      } else
        notice(
          e instanceof Error && e.message === "409"
            ? "Already changed on another screen. Refresh the queue."
            : "Update unconfirmed. Checking the latest orders…",
        );
    } finally {
      writing.current = false;
      if (!denied) reload.current();
      setBusy(false);
    }
  }
  async function toggle() {
    if (audio.current) {
      stopSound("");
      return;
    }
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
      audio.current = ctx;
      await ctx.resume();
      if (audio.current !== ctx) return;
      if (ctx.state !== "running") throw Error();
      ctx.onstatechange = () => {
        if (ctx && audio.current === ctx && ctx.state !== "running")
          stopSound(
            "Sound interrupted. Turn sound on again to hear new orders.",
          );
      };
      beep(ctx);
      warn("");
      setSound(true);
    } catch {
      if (audio.current === ctx)
        stopSound("Sound unavailable. Check your browser settings.");
    }
  }
  function testSound() {
    try {
      if (audio.current?.state !== "running") throw Error();
      beep(audio.current);
    } catch {
      stopSound("Sound unavailable. Check your browser settings.");
    }
  }
  return (
    <Workspace page="kitchen">
      <div className="kitchen">
        <main className="wrap">
          <div className="queueTop">
            <div>
              <small>
                {board?.shop}
                {board &&
                  " · " +
                    Object.values(board.lanes).reduce(
                      (total, lane) => total + lane.total,
                      0,
                    ) +
                    " active"}
              </small>
              <h1>Kitchen queue</h1>
            </div>
            <div className="queueTools">
              <span>
                {fresh ? (live ? "Live" : "Polling") : "Awaiting sync"}
              </span>
              <button onClick={() => reload.current()}>Refresh</button>
              <button aria-pressed={sound} onClick={toggle}>
                {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}Sound{" "}
                {sound ? "on" : "off"}
              </button>
              {sound && <button onClick={testSound}>Test sound</button>}
            </div>
          </div>
          <div role="status">{message}</div>
          {soundWarning && <div role="alert">{soundWarning}</div>}
          {board && (
            <div className="lanes">
              {(Object.keys(steps) as Ticket["stage"][]).map((stage) => {
                const { page, total } = board.lanes[stage];
                function move(delta: number) {
                  pages.current = { ...pages.current, [stage]: page + delta };
                  revision.current++;
                  setFresh(false);
                  reload.current();
                }
                const orders = board.orders.filter((o) => o.stage === stage);
                return (
                  <section key={stage}>
                    <h2>
                      {titles[stage]} <span>{total}</span>
                    </h2>
                    {total > board.size && (
                      <div
                        className="queueTools"
                        role="group"
                        aria-label={titles[stage] + " pages"}
                      >
                        <button
                          disabled={busy || !fresh || page === 0}
                          onClick={() => move(-1)}
                          aria-label={"Previous " + titles[stage] + " page"}
                        >
                          Prev
                        </button>
                        <span aria-live="polite">
                          {page + 1} / {Math.ceil(total / board.size)}
                        </span>
                        <button
                          disabled={
                            busy || !fresh || (page + 1) * board.size >= total
                          }
                          onClick={() => move(1)}
                          aria-label={"Next " + titles[stage] + " page"}
                        >
                          Next
                        </button>
                      </div>
                    )}
                    {!orders.length && (
                      <div className="noTickets">
                        <ChefHat />
                        No orders here
                      </div>
                    )}
                    {orders.map((o) => (
                      <article key={o.reference}>
                        <div className="tokenRow">
                          <b>#{o.token}</b>
                          <time>
                            {o.day}
                            <br />
                            {new Date(o.received).toLocaleTimeString("en-IN", {
                              timeZone: "Asia/Kolkata",
                            })}{" "}
                            IST
                          </time>
                        </div>
                        <p>
                          {o.payment === "cash"
                            ? "Cash received"
                            : {
                                test_upi: "UPI verified · Test",
                                test_card: "Card verified · Test",
                                external_card: "Card · Staff recorded",
                                external_upi: "UPI · Staff recorded",
                              }[o.payment]}
                        </p>
                        {o.parcel && <strong>Parcel · பார்சல்</strong>}
                        {o.counter && <p>Counter · {o.counter}</p>}
                        {o.items.map((item, i) => (
                          <p key={i}>
                            <b>{item.quantity} ×</b> {item.name}{" "}
                            <span>· {item.category}</span>
                          </p>
                        ))}
                        {stage === "ready" && board.role === "kitchen" ? (
                          <p>Awaiting counter pickup</p>
                        ) : (
                          <button
                            disabled={busy || !fresh}
                            onClick={() => advance(o)}
                          >
                            {labels[stage]}
                          </button>
                        )}
                      </article>
                    ))}
                  </section>
                );
              })}
            </div>
          )}
        </main>
      </div>
    </Workspace>
  );
}
