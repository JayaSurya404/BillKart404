"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Volume2, VolumeX, ArrowLeft, ChefHat } from "lucide-react";
import { Brand } from "../brand";
import "./kitchen.css";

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
  reference: string;
  parcel: boolean;
  counter: string | null;
  token: number;
  stage: keyof typeof steps;
  day: string;
  received: string;
  items: { name: string; category: string; quantity: number }[];
};
type Board = { shop: string; role: string; orders: Ticket[] };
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
    let socket: WebSocket | undefined,
      retry: number | undefined,
      watch: number | undefined;
    let previous: Set<string> | undefined;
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
        const count = next.orders.filter(
          (o) => o.stage === "paid" && !previous?.has(o.reference),
        ).length;
        if (previous && count && audio.current) beep(audio.current);
        notice(
          previous && count
            ? count + " new paid order" + (count === 1 ? "" : "s")
            : "",
        );
        previous = new Set(next.orders.map((o) => o.reference));
        setBoard(next);
      } catch (e) {
        if (!active) return;
        if (e instanceof Error && ["401", "403"].includes(e.message)) {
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
    function reconnect() {
      if (!active) return;
      setLive(false);
      clearTimeout(watch);
      clearTimeout(retry);
      retry = window.setTimeout(connect, 8000);
    }
    async function connect() {
      try {
        const { ticket } = await api("socket", {});
        if (!active) return;
        const ws = new WebSocket("ws://127.0.0.1:8000/v1/live");
        socket = ws;
        ws.onopen = () => ws.send(ticket);
        ws.onmessage = (e) => {
          if (!active) return;
          clearTimeout(watch);
          watch = window.setTimeout(() => ws.close(), 35000);
          setLive(true);
          if (e.data === "refresh") void read();
        };
        ws.onclose = reconnect;
      } catch {
        reconnect();
      }
    }
    void read();
    void connect();
    const poll = window.setInterval(read, 15000);
    window.addEventListener("online", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      active = false;
      socket?.close();
      clearInterval(poll);
      clearTimeout(retry);
      clearTimeout(watch);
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
    <div className="kitchen">
      <header className="wrap">
        <Brand />
        <Link href="/shops">
          <ArrowLeft size={16} />
          Shop settings
        </Link>
      </header>
      <main className="wrap">
        <div className="queueTop">
          <div>
            <small>{board?.shop}</small>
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
  );
}
