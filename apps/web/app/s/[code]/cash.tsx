import { useCallback, useState, useEffect } from "react";
import { subscribe } from "../../live";
import { Visit } from "../../visit";
import { OrderUpdates } from "../../order-updates";
import { Upi } from "./upi";
export type Receipt = {
  returned: number;
  method: "cash" | "upi" | "card" | "external_upi" | "external_card";
  gateway: "creating" | "review" | "pending" | "captured" | "failed" | null;
  source: "qr" | "staff";
  day: string | null;
  cancelled: string | null;
  parcel: boolean;
  fee: number;
  saving: number;
  has_pickup: boolean;
  pickup?: string;
  token: number | null;
  stage: "pending" | "paid" | "preparing" | "ready" | "collected" | "cancelled";
  reference: string;
  counter: string | null;
  total: number;
  expires: string;
  received: string | null;
  tender: number | null;
  change: number | null;
  status: "unpaid" | "paid" | "expired" | "cancelled";
  items: {
    name: string;
    tamil: string;
    category: string;
    quantity: number;
    price: number;
  }[];
};
type Draft = {
  modifiers: string[];
  weight_grams: number | null;
  id: string;
  price: number;
  quantity: number;
}[];
type Choices = {
  parcel?: boolean;
  fee?: number;
  saving?: number;
  pickup?: string;
  consent?: string;
  forget?: boolean;
};
type Ticket = Choices & { attempt: string; lines?: Draft; recover?: boolean };
export const rupees = (p: number) => "₹" + (p / 100).toFixed(2);

export function useCash(
  code: string,
  ta: boolean,
  clear: () => void,
  staff?: string,
  upi = false,
) {
  const key =
    "billkart:cash:v1:" + (staff ? "staff:" + staff + ":" : "") + code;
  const endpoint = staff
    ? "/merchant?action=assisted&shop=" + encodeURIComponent(staff)
    : "/public-menu/" + encodeURIComponent(code) + "?action=cash";
  const [ticket, setTicket] = useState<Ticket>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const data = JSON.parse(raw);
        if (typeof data?.attempt === "string")
          queueMicrotask(() =>
            setTicket({
              attempt: data.attempt,
              recover: !!(data.recover || data.lines),
            }),
          );
      }
    } catch {
      /* Storage is checked before submitting. */
    }
  }, [key]);
  const dismiss = useCallback(() => {
    try {
      localStorage.removeItem(key);
    } catch {
      /* Session state can still be cleared. */
    }
    setTicket(undefined);
    setReceipt(undefined);
    setError("");
  }, [key]);
  async function send(lines?: Draft, choices: Choices = {}) {
    if (pending) return;
    const next: Ticket = ticket
      ? { ...ticket, ...choices }
      : { attempt: crypto.randomUUID(), lines, ...choices };
    if (!next.lines && !ticket) return;
    if (!ticket) {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ attempt: next.attempt, recover: true }),
        );
      } catch {
        setError(
          ta
            ? "உலாவி சேமிப்பை அனுமதிக்கவும்."
            : "Allow browser storage before placing an order.",
        );
        return;
      }
      setTicket(next);
    }
    setPending(true);
    setError("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          staff
            ? { code, order: { ...next, recover: undefined } }
            : { ...next, recover: undefined },
        ),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 409 || res.status === 422 || res.status === 404) {
        dismiss();
        setError(
          ta
            ? "மெனுவைப் புதுப்பித்துச் சரிபார்க்கவும்."
            : "Could not place order. Refresh the menu and review prices, stock and opening hours.",
        );
        return;
      }
      if (!res.ok) throw Error();
      const data: Receipt = await res.json();
      setReceipt(data);
      if (next.lines || next.recover) {
        clear();
        const saved = { attempt: next.attempt };
        setTicket(saved);
        try {
          localStorage.setItem(key, JSON.stringify(saved));
        } catch {
          /* Replaying the same request is idempotent. */
        }
      }
    } catch {
      setError(
        ta
          ? "நிலையை மீண்டும் சரிபார்க்கவும்."
          : "Could not verify the order. Retry with the same reference.",
      );
    } finally {
      setPending(false);
    }
  }
  const paid = receipt?.status === "paid";
  const expired = receipt?.status === "expired";
  const finished =
    !!receipt?.cancelled ||
    (!!staff && !!receipt) ||
    expired ||
    (paid && (!receipt?.token || receipt.stage === "collected"));
  const canRefreshReturn =
    !staff &&
    paid &&
    finished &&
    receipt.returned < receipt.total &&
    !["external_card", "external_upi"].includes(receipt.method);
  useEffect(() => {
    if (!ticket || ticket.lines || (finished && !canRefreshReturn) || pending)
      return;
    let active = true;
    const controller = new AbortController();
    let timer: number,
      running = false,
      again = false,
      live = false;
    async function status() {
      if (!active) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      clearTimeout(timer);
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            staff
              ? { code, order: { attempt: ticket?.attempt } }
              : { attempt: ticket?.attempt },
          ),
          cache: "no-store",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
        });
        if (active && response.status === 404) {
          dismiss();
          setError(
            ta
              ? "ஆர்டர் கிடைக்கவில்லை. மீண்டும் ஆர்டர் செய்யும் முன் கவுண்டரில் சரிபார்க்கவும்."
              : "Order not found in this browser session. Check with the counter before ordering again.",
          );
          return;
        }
        if (!response.ok) throw Error();
        const latest: Receipt = await response.json();
        if (active) {
          if (ticket?.recover) {
            clear();
            const saved = { attempt: ticket.attempt };
            setTicket(saved);
            try {
              localStorage.setItem(key, JSON.stringify(saved));
            } catch {
              /* Status lookup remains safe to repeat. */
            }
          }
          setReceipt(latest);
          setError("");
        }
      } catch {
        if (active)
          setError(
            ta
              ? "நிலையை மீண்டும் சரிபார்க்கிறோம்."
              : "Status refresh delayed. Retrying…",
          );
      } finally {
        running = false;
        if (active && !finished)
          timer = window.setTimeout(status, again ? 0 : live ? 15000 : 6000);
        again = false;
      }
    }
    if (!finished) void status();
    const stop =
      staff || finished
        ? undefined
        : subscribe(
            async () => {
              const res = await fetch(
                "/public-menu/" + encodeURIComponent(code) + "?action=watch",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ attempt: ticket.attempt }),
                  signal: AbortSignal.any([
                    controller.signal,
                    AbortSignal.timeout(8000),
                  ]),
                  cache: "no-store",
                },
              );
              if (!res.ok) throw Error();
              return res.json();
            },
            status,
            (value) => {
              if (live && !value) void status();
              live = value;
            },
          );
    window.addEventListener("online", status);
    const onVisible = () => {
      if (!document.hidden) void status();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stop?.();
      window.removeEventListener("online", status);
      document.removeEventListener("visibilitychange", onVisible);
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    code,
    endpoint,
    staff,
    ticket,
    finished,
    canRefreshReturn,
    ta,
    pending,
    clear,
    key,
    dismiss,
  ]);
  const panel = ticket ? (
    <section className="cashTicket" aria-live="polite">
      <div className="receiptTitle">{ta ? "ஆர்டர் நிலை" : "Order status"}</div>
      {receipt && (
        <>
          <h2>
            {receipt.method === "external_card" ||
            receipt.method === "external_upi"
              ? (receipt.method === "external_card"
                  ? ta
                    ? "கார்டு"
                    : "Card"
                  : "UPI") +
                (ta ? " · கவுண்டரில் பதிவு செய்யப்பட்டது" : " · Recorded at counter")
              : receipt.method === "upi" || receipt.method === "card"
                ? (paid
                    ? receipt.method === "card"
                      ? "Test card · "
                      : "Test UPI · "
                    : "Razorpay · ") +
                  (paid
                    ? ta
                      ? "சரிபார்க்கப்பட்டது"
                      : "Verified"
                    : receipt.gateway === "review"
                      ? ta
                        ? "கவுண்டரை அணுகவும்"
                        : "Requires review"
                      : expired
                        ? ta
                          ? "காலாவதியானது"
                          : "Expired"
                        : receipt.gateway === "failed"
                          ? ta
                            ? "தோல்வி"
                            : "Failed"
                          : ta
                            ? "சரிபார்க்கப்படுகிறது"
                            : "Awaiting verification")
                : receipt.cancelled
                  ? paid
                    ? ta
                      ? receipt.returned >= receipt.total
                        ? "ரத்து செய்யப்பட்டது · பணம் திருப்பப்பட்டது"
                        : "ரத்து செய்யப்பட்டது · பணம் திரும்பப் பெற கவுண்டரை அணுகவும்"
                      : receipt.returned >= receipt.total
                        ? "Cancelled · cash returned"
                        : "Cancelled · check cash return at counter"
                    : ta
                      ? "ரத்து செய்யப்பட்டது · செலுத்த வேண்டாம்"
                      : "Cancelled · no payment due"
                  : paid
                    ? ta
                      ? "பணம் பெறப்பட்டது"
                      : "Cash received"
                    : expired
                      ? ta
                        ? "காலாவதியானது"
                        : "Expired · unpaid"
                      : ta
                        ? "பணம் செலுத்தவில்லை"
                        : "Unpaid · pay at counter"}
          </h2>
          {paid && receipt.token && (
            <div className="paidToken">
              <b>#{receipt.token}</b>
              {ta
                ? {
                    pending: "காத்திருக்கிறது",
                    paid: "வரிசையில்",
                    preparing: "தயாராகிறது",
                    ready: "தயார்",
                    collected: "வழங்கப்பட்டது",
                    cancelled: "ரத்து செய்யப்பட்டது",
                  }[receipt.stage]
                : {
                    pending: "Pending",
                    paid: "In queue",
                    preparing: "Preparing",
                    ready: "Ready for pickup",
                    collected: "Collected",
                    cancelled: "Cancelled",
                  }[receipt.stage]}
            </div>
          )}
          {receipt.counter && (
            <div>
              {ta ? "கவுண்டர்" : "Counter"} · {receipt.counter}
            </div>
          )}
          <div className="receiptSummary">
            <div>
              <small>{ta ? "ஆர்டர் எண்" : "Order reference"}</small>
              <b>{receipt.reference}</b>
            </div>
            <div>
              <small>{ta ? "மொத்தம்" : "Total"}</small>
              <b>{rupees(receipt.total)}</b>
            </div>
          </div>
          {!!receipt.returned && (
            <p>
              {ta ? "திருப்பிய தொகை" : "Refunded"} · {rupees(receipt.returned)}
            </p>
          )}
          {receipt.parcel && (
            <div>
              {ta ? "பார்சல் கட்டணம்" : "Parcel fee"} +{rupees(receipt.fee)}
            </div>
          )}
          {!!receipt.saving && (
            <div>
              {ta ? "கடை தள்ளுபடி" : "Shop discount"} −{rupees(receipt.saving)}
            </div>
          )}
          {receipt.has_pickup && (
            <button
              disabled={pending}
              onClick={() => send(undefined, { forget: true })}
            >
              {ta ? "பெயரை நீக்கு" : "Remove pickup nickname"}
            </button>
          )}
          {receipt.items.map((x, i) => (
            <div key={i}>
              {x.quantity} × {ta && x.tamil ? x.tamil : x.name}
            </div>
          ))}
          {upi &&
            receipt.status === "unpaid" &&
            receipt.total >= 100 &&
            receipt.gateway !== "review" && (
              <Upi
                code={code}
                attempt={ticket.attempt}
                reference={receipt.reference}
                ta={ta}
                refresh={() => void send()}
              />
            )}
          {receipt.method !== "cash" ? (
            <p>
              {paid
                ? receipt.day
                : ta
                  ? "ரொக்கமாகச் செலுத்த வேண்டாம்."
                  : "Do not pay again at the counter."}
            </p>
          ) : paid ? (
            <div>
              {ta ? "கொடுத்தது" : "Tender"} {rupees(receipt.tender!)} ·{" "}
              {ta ? "மீதி" : "Change"} {rupees(receipt.change!)}
            </div>
          ) : (
            !expired &&
            !receipt.cancelled && (
              <div>
                {ta
                  ? "ரொக்கம், UPI அல்லது கார்டு மூலம் கவுண்டரில் செலுத்தலாம். கடைசி நேரம்"
                  : "Pay with cash, external UPI or card at the counter. Show this reference before"}{" "}
                {new Date(receipt.expires).toLocaleTimeString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </div>
            )
          )}
        </>
      )}
      {paid && !staff && !receipt.cancelled && (
        <OrderUpdates
          key={ticket.attempt}
          code={code}
          attempt={ticket.attempt}
          ta={ta}
        />
      )}
      {paid && !staff && !receipt.cancelled && (
        <Visit
          key={ticket.attempt}
          code={code}
          attempt={ticket.attempt}
          ta={ta}
        />
      )}
      {!receipt && <b>{ta ? "ஆர்டர் நிலை" : "Order status"}</b>}
      {error && <div role="alert">{error}</div>}
      {finished ? (
        <>
          {canRefreshReturn && (
            <button disabled={pending} onClick={() => send()}>
              {ta ? "திருப்பிய தொகையைச் சரிபார்" : "Check refund status"}
            </button>
          )}
          <button disabled={pending} onClick={dismiss}>
            {ta ? "முடிந்தது" : "Done"}
          </button>
        </>
      ) : (
        <button disabled={pending} onClick={() => send()}>
          {pending
            ? "…"
            : ticket.lines
              ? ta
                ? "மீண்டும் முயலவும்"
                : "Retry same order"
              : ta
                ? "நிலையைப் பார்க்க"
                : "Check order status"}
        </button>
      )}
    </section>
  ) : error ? (
    <div role="alert">{error}</div>
  ) : null;
  return { panel, pending, ticket, error, send, receipt, dismiss };
}
