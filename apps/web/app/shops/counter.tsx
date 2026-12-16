import { useState } from "react";
import { ReceiptText } from "lucide-react";
import { rupees, type Receipt } from "../s/[code]/cash";

export function Counter({ shop, name }: { shop: string; name: string }) {
  const [reference, setReference] = useState("");
  const [order, setOrder] = useState<Receipt>();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [whole, fraction = ""] = amount.split(".");
  const tender = /^[0-9]{1,10}([.][0-9]{1,2})?$/.test(amount)
    ? Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
    : 0;
  async function request(receive = false) {
    if (busy) return;
    if (
      receive &&
      (!order ||
        tender < order.total ||
        !confirm(
          "Confirm cash received for " +
            order.reference +
            " at " +
            name +
            "? Tender " +
            rupees(tender) +
            ", change " +
            rupees(tender - order.total) +
            ".",
        ))
    )
      return;
    setBusy(true);
    setError("");
    setOrder(undefined);
    try {
      const response = await fetch(
        "/merchant?action=counter&shop=" + encodeURIComponent(shop),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ reference, tender: receive ? tender : null }),
        },
      );
      if (!response.ok) {
        setError(
          response.status === 404
            ? "Reference not found for this shop."
            : response.status === 409
              ? "Order changed or expired. Look it up again."
              : "Check your session and look up the reference again.",
        );
        return;
      }
      setOrder(await response.json());
      setAmount("");
    } catch {
      setError(
        "Connection lost. Check the reference again before collecting cash.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2>
        <ReceiptText />
        Cash counter
      </h2>
      <p>{name}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void request();
        }}
      >
        <label>
          Unpaid reference
          <input
            required
            disabled={busy}
            autoComplete="off"
            pattern="[A-F0-9]{10}"
            maxLength={10}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value.trim().toUpperCase());
              setOrder(undefined);
              setAmount("");
              setError("");
            }}
          />
        </label>
        <button disabled={busy}>{busy ? "Checking…" : "Look up order"}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {order && (
        <>
          <p role="status">
            <b>
              {order.status === "paid"
                ? "Cash received"
                : order.status === "expired"
                  ? "Expired · unpaid"
                  : "Unpaid"}{" "}
              · {rupees(order.total)}
            </b>
          </p>
          {order.parcel && <p>Parcel fee +{rupees(order.fee)}</p>}
          {!!order.saving && <p>Shop discount −{rupees(order.saving)}</p>}
          {order.pickup && <p>Pickup · {order.pickup}</p>}
          {order.counter && <p>Counter · {order.counter}</p>}
          {order.items.map((item, i) => (
            <p key={i}>
              {item.quantity} × {item.name} ({item.category}) ·{" "}
              {rupees(item.price * item.quantity)}
            </p>
          ))}
          {order.status === "paid" && (
            <p>
              {order.token && (
                <b>
                  Token #{order.token} · {order.stage} ·{" "}
                </b>
              )}
              Tender {rupees(order.tender!)} · Change {rupees(order.change!)}
            </p>
          )}
          {order.status === "unpaid" && (
            <>
              <p>
                Expires{" "}
                {new Date(order.expires).toLocaleTimeString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </p>
              <label>
                Cash tendered (₹)
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <p>
                {tender >= order.total
                  ? "Change due " + rupees(tender - order.total)
                  : "Enter at least " + rupees(order.total)}
              </p>
              <button
                disabled={busy || tender < order.total}
                onClick={() => request(true)}
              >
                Confirm cash received
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
