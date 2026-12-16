import { Upi } from "../s/[code]/upi";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ReceiptText } from "lucide-react";
import { rupees, type Receipt } from "../s/[code]/cash";

export function Counter({
  shop,
  name,
  role = "owner",
  initial,
  upiCode,
  next,
}: {
  shop: string;
  name: string;
  role?: string;
  initial?: Receipt;
  upiCode?: string;
  next?: () => void;
}) {
  const [reference, setReference] = useState(initial?.reference ?? "");
  const [reason, setReason] = useState("");
  const [order, setOrder] = useState<Receipt | undefined>(initial);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (
      !order ||
      busy ||
      order.method !== "upi" ||
      order.status !== "unpaid" ||
      order.gateway === "review"
    )
      return;
    const controller = new AbortController();
    async function poll() {
      try {
        const result = await fetch(
          "/merchant?action=counter&shop=" + encodeURIComponent(shop),
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reference }),
            signal: controller.signal,
          },
        );
        if (!result.ok) throw Error();
        const latest: Receipt = await result.json();
        if (!controller.signal.aborted) setOrder(latest);
      } catch {
        if (!controller.signal.aborted)
          setError("Refresh the order to check UPI status.");
      }
    }
    const timer = window.setTimeout(poll, 6000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [order, busy, shop, reference]);
  const [whole, fraction = ""] = amount.split(".");
  const tender = /^[0-9]{1,10}([.][0-9]{1,2})?$/.test(amount)
    ? Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
    : 0;
  async function request(receive = false, cancel = false) {
    if (
      cancel &&
      (!order ||
        !reason ||
        !confirm(
          "Cancel " +
            reference +
            " at " +
            name +
            "? " +
            (order.status === "paid"
              ? "This keeps the cash receipt and token. Handle the cash return separately."
              : "No cash will be collected."),
        ))
    )
      return;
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
        "/merchant?action=" +
          (cancel ? "cancel" : "counter") +
          "&shop=" +
          encodeURIComponent(shop),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(
            cancel
              ? { reference, stage: order?.stage, reason }
              : { reference, tender: receive ? tender : null },
          ),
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
      setReason("");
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
    <section className="cashDesk">
      <h2>
        <ReceiptText />
        Payment counter
      </h2>
      <p>{name}</p>
      {!initial && (
        <p>
          <Link className="btn small" href={"/counter/" + shop}>
            New counter bill
          </Link>
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void request();
        }}
      >
        <label>
          Order reference
          <input
            required
            readOnly={!!initial}
            disabled={busy}
            autoComplete="off"
            pattern="[A-F0-9]{10}"
            maxLength={10}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value.trim().toUpperCase());
              setReason("");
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
              {order.method === "upi"
                ? order.status === "paid"
                  ? "Test UPI verified"
                  : order.status === "expired"
                    ? "Test UPI expired · check payment"
                    : "Test UPI · " + order.gateway + " · do not collect cash"
                : order.cancelled
                  ? order.status === "paid"
                    ? order.returned >= order.total
                      ? "Cancelled · cash returned"
                      : "Cancelled · cash return needs review"
                    : "Cancelled · unpaid"
                  : order.status === "paid"
                    ? "Cash received"
                    : order.status === "expired"
                      ? "Expired · unpaid"
                      : "Unpaid"}{" "}
              · {rupees(order.total)}
            </b>
          </p>
          <p>
            {order.source === "staff" ? "Staff bill" : "QR order"} ·{" "}
            {order.method === "upi" ? "Test UPI" : "Cash"} · {order.reference}
          </p>
          {!!order.returned && <p>Refunded · {rupees(order.returned)}</p>}
          {order.parcel && <p>Parcel fee +{rupees(order.fee)}</p>}
          {!!order.saving && <p>Shop discount −{rupees(order.saving)}</p>}
          {order.pickup && (
            <p className="privateName">Pickup · {order.pickup}</p>
          )}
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
                  Token #{order.token} · {order.day} · {order.stage} ·{" "}
                </b>
              )}
              {order.method === "cash" && (
                <>
                  Tender {rupees(order.tender!)} · Change{" "}
                  {rupees(order.change!)}
                </>
              )}
            </p>
          )}
          {upiCode &&
            order.total >= 100 &&
            order.status === "unpaid" &&
            order.gateway !== "review" && (
              <Upi
                code={upiCode}
                reference={reference}
                shop={shop}
                refresh={() => void request()}
              />
            )}
          {order.method === "cash" &&
            (order.status === "unpaid" ||
              (order.stage === "paid" && role !== "cashier")) && (
              <details>
                <summary>Cancel order</summary>
                <label>
                  Reason
                  <select
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  >
                    <option value="">Select a reason</option>
                    <option value="customer">Customer request</option>
                    <option value="duplicate">Duplicate order</option>
                    <option value="unavailable">Item unavailable</option>
                    <option value="entry">Entry mistake</option>
                  </select>
                </label>
                <button
                  disabled={!reason || busy}
                  onClick={() => request(false, true)}
                >
                  Confirm cancellation
                </button>
              </details>
            )}
          {order.method === "cash" && order.status === "unpaid" && (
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
          <button
            onClick={(e) => {
              const section = e.currentTarget.closest("section");
              section?.classList.add("printing");
              try {
                window.print();
              } finally {
                section?.classList.remove("printing");
              }
            }}
          >
            {order.method === "cash"
              ? "Print cash bill"
              : "Print UPI test receipt"}
          </button>
          {next && (
            <button disabled={busy} onClick={next}>
              Next customer
            </button>
          )}
        </>
      )}
    </section>
  );
}
