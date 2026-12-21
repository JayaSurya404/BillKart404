"use client";
import { useCallback, useEffect, useRef, useState } from "react";

import { RefreshCw, Wallet, AlertCircle } from "lucide-react";
import { Workspace } from "../workspace";
import "./finance.css";

type Order = {
  reference: string;
  method: "cash" | "upi" | "card" | "external_upi" | "external_card";
  total: number;
  received_at: string | null;
  cancelled: boolean;
  reserved: number;
  refunded: number;
  latest: string | null;
  fee: number | null;
  tax: number | null;
  settled: number;
  issue: string | null;
};
type Report = {
  shop: string;
  role: string;
  sandbox: boolean;
  count: number;
  gross: number;
  fees: number;
  cash: number;
  upi: number;
  card: number;
  external_card: number;
  external_upi: number;
  refunds: number;
  settled: number;
  alerts: number;
  sync: { checked: string; issue: string | null } | null;
  orders: Order[];
  journal: {
    reference: string;
    kind: string;
    posted_at: string;
    amount: number;
    debit: string;
    credit: string;
  }[];
  payouts: { batch_suffix: string; settled_at: string; net: number }[];
};
const money = (n: number) =>
  "₹" +
  (n / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const date = (s: string) =>
  new Date(s).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const endpoint = (action: string) =>
  "/merchant?action=" +
  action +
  "&shop=" +
  encodeURIComponent(new URLSearchParams(location.search).get("shop") ?? "");
const balance = (row: Order) => row.total - row.refunded - row.reserved;
const describe = (value: string) => value.replaceAll("_", " ");
const label = (o: Order) =>
  ({
    cash: "Cash",
    upi: o.received_at ? "UPI · Test" : "Razorpay · Test",
    card: "Card · Test",
    external_card: "External card · Staff recorded",
    external_upi: "External UPI · Staff recorded",
  })[o.method];

export default function Finance() {
  const [data, setData] = useState<Report>();
  const [offset, page] = useState(0);
  const [busy, working] = useState(false);
  const [message, notify] = useState("");
  const [error, fail] = useState("");
  const [order, select] = useState<Order>();
  const [key, setKey] = useState("");
  const [amount, edit] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(0);
  const load = useCallback(async (start: number) => {
    const seq = ++active.current;
    working(true);
    fail("");
    try {
      const response = await fetch(endpoint("finance") + "&offset=" + start, {
        cache: "no-store",
      });
      if (!response.ok)
        throw Error(
          response.status === 403
            ? "Owner or accountant access required."
            : "Sign in again or retry.",
        );
      const report: Report = await response.json();
      if (active.current === seq) {
        setData(report);
        page(start);
      }
    } catch (e) {
      if (active.current === seq) {
        setData(undefined);
        fail(e instanceof Error ? e.message : "Unable to load finance.");
      }
    } finally {
      if (active.current === seq) working(false);
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void load(0), 0);
    return () => clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (order) dialog.current?.showModal();
  }, [order]);
  const pending = data?.orders.some(
    (o) =>
      o.latest === "pending" ||
      o.latest === "queued" ||
      o.issue === "refund_syncing",
  );
  useEffect(() => {
    if (!pending || busy || order) return;
    const timer = setTimeout(() => void load(offset), 7000);
    return () => clearTimeout(timer);
  }, [pending, busy, order, offset, load]);
  const [whole, fraction = ""] = amount.split(".");
  const paise = /^\d{1,10}(\.\d{1,2})?$/.test(amount)
    ? Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
    : 0;
  async function refund(row: Order, reason: string) {
    if (busy || !paise || paise > balance(row)) return;
    working(true);
    notify("");
    fail("");
    try {
      const res = await fetch(endpoint("refund"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reference: row.reference,
          request_id: key,
          method: row.method,
          amount: paise,
          balance: balance(row),
          reason,
          cash_returned: row.method === "cash",
        }),
      });
      if (!res.ok)
        throw Error(
          res.status === 409
            ? "Balance changed or reconciliation pending. Check the order before retrying."
            : "Request not confirmed. Verify the journal before retrying.",
        );
      await res.json();
      notify(
        row.reference +
          " · " +
          money(paise) +
          " · " +
          (row.method === "cash"
            ? "Cash return recorded"
            : "Test refund requested. Check the order for its current status."),
      );
    } catch (e) {
      notify(
        e instanceof Error ? e.message : "Check the order before retrying.",
      );
    } finally {
      dialog.current?.close();
      select(undefined);
      await load(offset);
    }
  }
  return (
    <Workspace page="finance">
      <main className="finance wrap">
        <div className="finTitle">
          <div>
            <small>{data?.shop ?? "Merchant"} · All time · IST</small>
            <h1>Finance</h1>
          </div>
          <button onClick={() => load(offset)} disabled={busy}>
            <RefreshCw size={16} />
            {busy ? "Checking…" : "Refresh"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {data && (
          <>
            <div className="finGrid">
              {[
                ["Gross sales", data.gross],
                ["Refunded", data.refunds],
                ["Net cash", data.cash],
                ["Test UPI before fees", data.upi],
                ["Test card before fees", data.card],
                ["External UPI", data.external_upi],
                ["External card", data.external_card],
                ["Gateway fees", data.fees],
              ].map(([title, value]) => (
                <div key={title}>
                  <small>{title}</small>
                  <strong>{money(Number(value))}</strong>
                </div>
              ))}
            </div>
            <section className="payout">
              <h2>
                <Wallet /> Settlement report
              </h2>
              <p>
                Provider-confirmed test settlement lines ·{" "}
                <b>
                  {data.payouts.length ? money(data.settled) : "None reported"}
                </b>
              </p>
              <p>
                {data.sandbox
                  ? "Razorpay Test Mode · No live payouts"
                  : "Gateway unavailable for this shop"}
                {data.sync && " · Last check " + date(data.sync.checked)}
              </p>
              {data.sync?.issue && (
                <p role="alert">{describe(data.sync.issue)}</p>
              )}
              {data.payouts.map((p) => (
                <div className="finRow" key={p.settled_at + p.batch_suffix}>
                  <span>
                    Batch …{p.batch_suffix} · {date(p.settled_at)}
                  </span>
                  <b>{money(p.net)}</b>
                </div>
              ))}
            </section>
            <h2>
              Reconciliation <small>{data.count} orders</small>
            </h2>
            {!!data.alerts && (
              <p className="attention">
                <AlertCircle size={18} />
                {data.alerts} need review · Shown first
              </p>
            )}
            <section>
              {!data.count && <p>No recorded payments yet.</p>}
              {data.orders.map((o) => (
                <div className="finRow" key={o.reference}>
                  <div>
                    <b>{o.reference}</b>
                    <small>
                      {label(o)} ·{" "}
                      {o.received_at ? date(o.received_at) : "Unverified"}
                      {o.cancelled ? " · Cancelled" : ""}
                    </small>
                    {o.issue && (
                      <strong className="attention">{describe(o.issue)}</strong>
                    )}
                    {(o.method === "upi" || o.method === "card") &&
                      o.fee !== null && (
                        <small>
                          Fee {money(o.fee)} including tax {money(o.tax ?? 0)} ·
                          Settled {money(o.settled)}
                        </small>
                      )}
                  </div>
                  <div>
                    <b>{money(o.total)}</b>
                    <small>
                      Returned {money(o.refunded)}
                      {o.latest ? " · " + o.latest : ""}
                    </small>
                    {!!o.reserved && (
                      <small>Reserved {money(o.reserved)}</small>
                    )}
                  </div>
                  {data.role === "owner" &&
                    o.received_at &&
                    !o.reserved &&
                    balance(o) > 0 &&
                    (o.method === "cash" ||
                      ((o.method === "upi" || o.method === "card") &&
                        data.sandbox &&
                        (!o.issue ||
                          ["refund_failed", "settlement_pending"].includes(
                            o.issue,
                          )))) && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          setKey(crypto.randomUUID());
                          edit((balance(o) / 100).toFixed(2));
                          select(o);
                        }}
                      >
                        {o.method === "cash" ? "Record cash return" : "Refund"}
                      </button>
                    )}
                </div>
              ))}
            </section>
            {data.count > 40 && (
              <nav>
                <button
                  disabled={busy || !offset}
                  onClick={() => load(offset - 40)}
                >
                  Previous
                </button>
                <button
                  disabled={busy || offset + 40 >= data.count}
                  onClick={() => load(offset + 40)}
                >
                  Next
                </button>
              </nav>
            )}
            <h2>
              Journal <small>Latest 50 entries</small>
            </h2>
            <section>
              {!data.journal.length && <p>No journal entries.</p>}
              {data.journal.map((j, i) => (
                <div key={i} className="finRow">
                  <div>
                    <b>
                      {j.reference} · {j.kind}
                    </b>
                    <small>{date(j.posted_at)}</small>
                  </div>
                  <span>
                    Dr {j.debit} · Cr {j.credit}
                  </span>
                  <b>{money(j.amount)}</b>
                </div>
              ))}
            </section>
          </>
        )}
        <dialog
          ref={dialog}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          onClose={() => select(undefined)}
        >
          {order && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void refund(
                  order,
                  String(new FormData(e.currentTarget).get("reason")),
                );
              }}
            >
              <h2>
                {order.method === "cash"
                  ? "Record cash return"
                  : "Refund test payment"}
              </h2>
              <p>
                {order.reference} · {label(order)}
                <br />
                Available {money(balance(order))}
              </p>
              <label>
                Amount (₹)
                <input
                  required
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
              <label>
                Reason
                <select name="reason" required defaultValue="">
                  <option value="">Choose reason</option>
                  <option value="return">Customer return</option>
                  <option value="cancelled">Cancellation</option>
                  <option value="duplicate">Duplicate payment</option>
                  <option value="service">Service issue</option>
                </select>
              </label>
              <label>
                <input type="checkbox" required key={amount} />{" "}
                {order.method === "cash"
                  ? "I have handed this amount back in cash."
                  : "Submit this amount to Razorpay Test Mode."}
              </label>
              <p>Refunds leave kitchen status and stock unchanged.</p>
              <nav>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => dialog.current?.close()}
                >
                  Cancel
                </button>
                <button
                  className="submit"
                  disabled={busy || paise < 1 || paise > balance(order)}
                >
                  Confirm {money(paise)}
                </button>
              </nav>
            </form>
          )}
        </dialog>
      </main>
    </Workspace>
  );
}
