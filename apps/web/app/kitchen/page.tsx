"use client";
import { useEffect, useRef, useState } from "react";

import { Volume2, VolumeX, ChefHat } from "lucide-react";
import { Workspace } from "../workspace";
import "./kitchen.css";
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
type Board = {
  cursor: number;
  paid_count: number;
  shop: string;
  role: string;
  orders: Ticket[];
};
async function api(action: string, body?: object) {
  const id = new URLSearchParams(location.search).get("shop") ?? "";
  const r = await fetch(
    "/merchant?action=" + action + "&shop=" + encodeURIComponent(id),
    {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    },
  );
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
function beep(ctx: AudioContext) {
  const tone = ctx.createOscillator(),
    gain = ctx.createGain();
  tone.frequency.value = 740;
  gain.gain.setValueAtTime(0.12, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
  tone.connect(gain).connect(ctx.destination);
  tone.start();
  tone.stop(ctx.currentTime + 0.45);
}
export default function Kitchen() {
  const [board, setBoard] = useState<Board>();
  const [live, setLive] = useState(false);
  const [sound, setSound] = useState(false);
  const [message, notice] = useState("Loading orders…");
  const [busy, setBusy] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    let active = true,
      running = false,
      again = false;
    let previous: Pick<Board, "cursor" | "paid_count"> | undefined;
    async function read() {
      if (!active) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const next: Board = await api("kitchen");
        if (!active) return;
        if (previous && next.cursor < previous.cursor) return;
        const count = previous ? next.paid_count - previous.paid_count : 0;
        if (count > 0 && audio.current) {
          try {
            beep(audio.current);
          } catch {
            setSound(false);
            audio.current = null;
          }
        }
        notice(
          count > 0
            ? count +
                " new paid order" +
                (count === 1 ? "" : "s") +
                " since last update"
            : "",
        );
        previous = { cursor: next.cursor, paid_count: next.paid_count };
        setBoard(next);
      } catch (e) {
        if (!active) return;
        if (e instanceof Error && ["401", "403"].includes(e.message)) {
          previous = undefined;
          setBoard(undefined);
          notice("Access denied. Check your sign-in and shop role.");
        } else
          notice("Queue refresh failed. Orders may be out of date. Retrying…");
      } finally {
        running = false;
        if (again) {
          again = false;
          void read();
        }
      }
    }
    reload.current = read;
    void read();
    const stop = subscribe(() => api("socket", {}), read, setLive);
    const poll = window.setInterval(read, 15000);
    window.addEventListener("online", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      active = false;
      stop();
      clearInterval(poll);
      window.removeEventListener("online", read);
      document.removeEventListener("visibilitychange", read);
      void audio.current?.close();
      audio.current = null;
    };
  }, []);
  async function advance(order: Ticket) {
    setBusy(true);
    try {
      await api("kitchen", {
        reference: order.reference,
        stage: steps[order.stage],
      });
      reload.current();
    } catch (e) {
      reload.current();
      notice(
        e instanceof Error && e.message === "409"
          ? "Already changed on another screen. Refresh the queue."
          : "Update failed. Refresh before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggle() {
    if (audio.current) {
      void audio.current.close();
      audio.current = null;
      setSound(false);
      return;
    }
    try {
      const ctx = new AudioContext();
      await ctx.resume();
      audio.current = ctx;
      beep(ctx);
      setSound(true);
    } catch {
      notice("Sound unavailable. Check browser settings.");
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
                {board && " · " + board.orders.length + " active"}
              </small>
              <h1>Kitchen queue</h1>
            </div>
            <div className="queueTools">
              <span>{live ? "Live" : "Polling"}</span>
              <button onClick={() => reload.current()}>Refresh</button>
              <button aria-pressed={sound} onClick={toggle}>
                {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}Sound{" "}
                {sound ? "on" : "off"}
              </button>
            </div>
          </div>
          <div role="status">{message}</div>
          {board && (
            <div className="lanes">
              {(Object.keys(steps) as Ticket["stage"][]).map((stage) => {
                const orders = board.orders.filter((o) => o.stage === stage);
                return (
                  <section key={stage}>
                    <h2>
                      {titles[stage]} <span>{orders.length}</span>
                    </h2>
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
                          <button disabled={busy} onClick={() => advance(o)}>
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
