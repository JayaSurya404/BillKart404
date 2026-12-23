"use client";
import { useState, useEffect, useRef } from "react";
type Ad = { id: string; sponsor: string; headline: string; ends: string };
async function send(code: string, action: string, id?: string) {
  try {
    const r = await fetch("/sponsored", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, action, id }),
      cache: "no-store",
      referrerPolicy: "origin",
      signal: AbortSignal.timeout(2400),
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
export function Sponsor({ code, ta }: { code: string; ta: boolean }) {
  const [ad, set] = useState<Ad>(),
    [seen, mark] = useState(false),
    [details, show] = useState("");
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = slot.current;
    if (!el || !("IntersectionObserver" in window)) return;
    let active = true;
    let visible = false;
    function offer() {
      if (!visible || document.hidden || !active) return;
      document.removeEventListener("visibilitychange", offer);
      observer.disconnect();
      void send(code, "offer").then((r) => {
        if (active && r?.id) set(r);
      });
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      offer();
    });
    document.addEventListener("visibilitychange", offer);
    observer.observe(el);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", offer);
      observer.disconnect();
    };
  }, [code]);
  useEffect(() => {
    const el = slot.current;
    if (!el || !ad) return;
    let active = true,
      started = false,
      visible = false;
    const check = async () => {
      if (document.hidden) return;
      if (Date.parse(ad.ends) <= Date.now()) {
        set(undefined);
        return;
      }
      const ok = await send(code, "check", ad.id);
      if (active && !ok?.active) set(undefined);
    };
    const view = () => {
      if (started || !visible || document.hidden) return;
      started = true;
      void send(code, "view", ad.id).then((r) => {
        if (active) {
          if (r?.active) mark(true);
          else set(undefined);
        }
      });
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.intersectionRatio >= 0.5;
        view();
      },
      { threshold: 0.5 },
    );
    observer.observe(el);
    function resume() {
      if (started) void check();
      else view();
    }
    document.addEventListener("visibilitychange", resume);
    const timer = setInterval(check, 15000);
    const expiry = setTimeout(
      () => set(undefined),
      Math.min(2147483647, Math.max(0, Date.parse(ad.ends) - Date.now())),
    );
    return () => {
      active = false;
      clearInterval(timer);
      clearTimeout(expiry);
      observer.disconnect();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [code, ad]);
  return (
    <div ref={slot} style={{ minHeight: 1 }}>
      {ad && (
        <aside className="localSponsor">
          <small>
            {ta ? "விளம்பரம்" : "Sponsored"} · {ad.sponsor}
          </small>
          <strong>{ad.headline}</strong>
          {details ? (
            <p>{details}</p>
          ) : (
            <button
              disabled={!seen}
              onClick={async () => {
                const r = await send(code, "click", ad.id);
                if (r?.details) show(r.details);
                else set(undefined);
              }}
            >
              {ta ? "விவரங்கள்" : "View details"}
            </button>
          )}
        </aside>
      )}
    </div>
  );
}
