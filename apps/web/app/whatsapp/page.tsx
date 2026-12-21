"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Brand } from "../brand";
import "../customers/customers.css";
type Activity = {
  configured: boolean;
  enabled: boolean;
  templates: { name: string; body: string; approved: boolean }[];
  rows: { ref: string; kind: string; status: string; changed: string }[];
};
export default function WhatsApp() {
  const [data, set] = useState<Activity>(),
    [error, fail] = useState(false),
    [reload, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const id = new URLSearchParams(location.search).get("shop") ?? "";
    fetch("/merchant?action=whatsapp&shop=" + encodeURIComponent(id), {
      method: "POST",
      body: "{}",
      cache: "no-store",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((d) => {
        if (!controller.signal.aborted) set(d);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [reload]);
  return (
    <main className="wrap crm">
      <header>
        <Brand />
        <Link href="/shops">← Shops</Link>
      </header>
      <small>Shop owner · Transactional messages</small>
      <h1>WhatsApp</h1>
      <p>
        Guests can request their paid receipt and pickup alert from their own
        receipt page. No promotions or contact lists.
      </p>
      <div className="crActions">
        <button
          disabled={!data && !error}
          onClick={() => {
            set(undefined);
            fail(false);
            refresh((n) => n + 1);
          }}
        >
          Refresh
        </button>
      </div>
      {error ? (
        <p role="alert">Check sign-in and shop ownership, then refresh.</p>
      ) : !data ? (
        <p role="status">Checking sender…</p>
      ) : (
        <>
          <section>
            <h2>
              {data.enabled
                ? "Test sender enabled"
                : data.configured
                  ? "Sending paused"
                  : "Sender not configured"}
            </h2>
            <p>
              {data.enabled
                ? "Only the approved test number can receive messages."
                : "Receipts and order tracking remain available in BillKart. Sending requires a verified sender, approved templates and an authorised test number."}
            </p>
            {data.templates.map((t) => (
              <div key={t.name}>
                <b>
                  {t.name} · {t.approved ? "Verified" : "Unverified"}
                </b>
                <p>{t.body}</p>
              </div>
            ))}
          </section>
          <section>
            <h2>Recent updates</h2>
            <small>
              Accepted means Meta received the request. Unknown means delivery
              could not be confirmed.
            </small>
            {!data.rows.length && <p>No message requests for this shop.</p>}
            {data.rows.map((r) => (
              <div className="crRow" key={r.ref + r.kind}>
                <b>
                  {r.ref} ·{" "}
                  {r.kind === "ready" ? "Pickup alert" : "Paid receipt"}
                </b>
                <span>{r.status}</span>
                <small>
                  {new Date(r.changed).toLocaleString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })}{" "}
                  IST
                </small>
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
