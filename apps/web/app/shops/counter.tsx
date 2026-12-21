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
  onChange,
}: {
  shop: string;
  name: string;
  role?: string;
  initial?: Receipt;
  upiCode?: string;
  next?: () => void;
  onChange?: () => void;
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
    let failures = 0;
    let timer: number;
    async function poll() {
      if (controller.signal.aborted) return;
      try {
        const result = await fetch(
          "/merchant?action=counter&shop=" + encodeURIComponent(shop),
          {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reference }),
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(8000),
            ]),
          },
        );
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(result.status)) {
          setOrder(undefined);
          setError("Check your session and look up the reference again.");
          return;
        }
        if (!result.ok) throw Error();
        const latest: Receipt = await result.json();
        if (!controller.signal.aborted) {
          setError("");
          setOrder(latest);
        }
      } catch {
        if (controller.signal.aborted) return;
        if (++failures > 3) {
          setError(
            "Payment status unavailable. Look up the order before collecting again.",
          );
          return;
        }
        setError("Rechecking payment status. Do not collect again.");
        timer = window.setTimeout(poll, 6000 * 2 ** (failures - 1));
      }
    }
    timer = window.setTimeout(poll, 6000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [order, busy, shop, reference]);
  const [whole, fraction = ""] = amount.split(".");
  const tender = /^[0-9]{1,10}([.][0-9]{1,2})?$/.test(amount)
    ? Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
    : 0;
  async function request(
    receive = false,
    cancel = false,
    external?: "external_upi" | "external_card",
  ) {
    if (
      external &&
      (!order ||
        !confirm(
          "Record " +
            rupees(order.total) +
            " for " +
            order.reference +
            " at " +
            name +
            " as received via " +
            (external === "external_card" ? "card terminal" : "external UPI") +
            "? Verify the successful payment on your own terminal or merchant account first. BillKart cannot verify or refund it.",
        ))
    )
      return;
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
    const switching = receive && order?.method === "upi";
    if (
      receive &&
      (!order ||
        tender < order.total ||
        !confirm(
          (switching
            ? "Confirm all checkout windows are closed and nobody tried to pay. A late payment is still possible. Check Razorpay and record cash for "
            : "Confirm cash received for ") +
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
          (cancel ? "cancel" : switching ? "switch-cash" : "counter") +
          "&shop=" +
          encodeURIComponent(shop),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(
            cancel
              ? { reference, stage: order?.stage, reason }
              : external
                ? { reference, external, expected: order?.total }
                : switching
                  ? { reference, expected: order?.total, tender }
                  : { reference, tender: receive ? tender : null },
          ),
        },
      );
      if (!response.ok) {
        setError(
          switching
            ? "Cash switch not confirmed. Check the order and Razorpay before accepting payment."
            : response.status === 404
              ? "Reference not found for this shop."
              : response.status === 409
                ? "Order changed or expired. Look it up again."
                : "Check your session and look up the reference again.",
        );
        return;
      }
      setOrder(await response.json());
      if (receive || cancel || external) onChange?.();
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
      {!initial && !onChange && (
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
              {order.method === "external_card" ||
              order.method === "external_upi"
                ? "Recorded by staff"
                : order.method === "card"
                  ? "Test card verified"
                  : order.method === "upi"
                    ? order.status === "paid"
                      ? "Test UPI verified"
                      : order.status === "expired"
                        ? "Test checkout expired · check payment"
                        : "Razorpay test · " +
                          order.gateway +
                          " · do not collect again"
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
            {
              {
                cash: order.status === "paid" ? "Cash" : "Counter",
                upi: order.status === "paid" ? "Test UPI" : "Razorpay test",
                card: "Test card",
                external_upi: "External UPI",
                external_card: "External card",
              }[order.method]
            }{" "}
            · {order.reference}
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
          {(order.method === "cash" ||
            (order.method === "upi" && order.gateway === "pending")) &&
            order.status === "unpaid" && (
              <>
                <p>
                  Expires{" "}
                  {new Date(order.expires).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })}{" "}
                  IST
                </p>
                {order.method === "upi" && (
                  <p>
                    Unused checkout only. Close it on every device. Never switch
                    if someone tried to pay. Wait for a cash receipt before
                    keeping the money.
                  </p>
                )}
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
                  {order.method === "upi"
                    ? "Check Razorpay and switch to cash"
                    : "Confirm cash received"}
                </button>
                {order.method === "cash" && (
                  <>
                    <p>
                      Already paid outside BillKart? Check the merchant account
                      or terminal first. A screenshot is insufficient.
                    </p>
                    <button
                      disabled={busy || !!amount}
                      onClick={() => request(false, false, "external_upi")}
                    >
                      Record external UPI
                    </button>
                    <button
                      disabled={busy || !!amount}
                      onClick={() => request(false, false, "external_card")}
                    >
                      Record card terminal payment
                    </button>
                    {amount && (
                      <p>Clear cash tender to record an external payment.</p>
                    )}
                  </>
                )}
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
            {order.status !== "paid"
              ? "Print order reference"
              : order.method === "cash"
                ? "Print cash bill"
                : "Print payment receipt"}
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
