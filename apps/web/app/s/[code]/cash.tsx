import { useState, useEffect } from "react";
export type Receipt = {
  token: number | null;
  stage: "pending" | "paid" | "preparing" | "ready" | "collected";
  reference: string;
  counter: string | null;
  total: number;
  expires: string;
  received: string | null;
  tender: number | null;
  change: number | null;
  status: "unpaid" | "paid" | "expired";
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
type Ticket = { attempt: string; lines?: Draft };
export const rupees = (p: number) => "₹" + (p / 100).toFixed(2);

export function useCash(code: string, ta: boolean, clear: () => void) {
  const key = "billkart:cash:v1:" + code;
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
          queueMicrotask(() => setTicket(data));
      }
    } catch {
      /* Storage is checked before submitting. */
    }
  }, [key]);
  function dismiss() {
    try {
      localStorage.removeItem(key);
    } catch {
      /* Session state can still be cleared. */
    }
    setTicket(undefined);
    setReceipt(undefined);
    setError("");
  }
  async function send(lines?: Draft) {
    if (pending) return;
    const next = ticket ?? { attempt: crypto.randomUUID(), lines };
    if (!next.lines && !ticket) return;
    if (!ticket) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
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
      const res = await fetch(
        "/public-menu/" + encodeURIComponent(code) + "?action=cash",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        },
      );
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
      if (next.lines) {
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
    expired || (paid && (!receipt?.token || receipt.stage === "collected"));
  useEffect(() => {
    if (!ticket || ticket.lines || finished) return;
    let active = true;
    const controller = new AbortController();
    let timer: number;
    async function status() {
      try {
        const response = await fetch(
          "/public-menu/" + encodeURIComponent(code) + "?action=cash",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(ticket),
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) throw Error();
        const latest: Receipt = await response.json();
        if (active) {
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
        if (active) timer = window.setTimeout(status, 6000);
      }
    }
    void status();
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [code, ticket, finished, ta]);
  const panel = ticket ? (
    <section className="cashTicket" aria-live="polite">
      {receipt && (
        <>
          <h2>
            {paid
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
                  }[receipt.stage]
                : {
                    pending: "Pending",
                    paid: "In queue",
                    preparing: "Preparing",
                    ready: "Ready for pickup",
                    collected: "Collected",
                  }[receipt.stage]}
            </div>
          )}
          {receipt.counter && (
            <div>
              {ta ? "கவுண்டர்" : "Counter"} · {receipt.counter}
            </div>
          )}
          <b>{receipt.reference}</b> · {rupees(receipt.total)}
          {receipt.items.map((x, i) => (
            <div key={i}>
              {x.quantity} × {ta && x.tamil ? x.tamil : x.name}
            </div>
          ))}
          {paid ? (
            <div>
              {ta ? "கொடுத்தது" : "Tender"} {rupees(receipt.tender!)} ·{" "}
              {ta ? "மீதி" : "Change"} {rupees(receipt.change!)}
            </div>
          ) : (
            !expired && (
              <div>
                {ta
                  ? "கவுண்டரில் காட்டவும். கடைசி நேரம்"
                  : "Show this reference before"}{" "}
                {new Date(receipt.expires).toLocaleTimeString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </div>
            )
          )}
        </>
      )}
      {!receipt && <b>{ta ? "ஆர்டர் நிலை" : "Cash order status"}</b>}
      {error && <div role="alert">{error}</div>}
      {finished ? (
        <button onClick={dismiss}>{ta ? "முடிந்தது" : "Done"}</button>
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
  return { panel, pending, ticket, error, send };
}
