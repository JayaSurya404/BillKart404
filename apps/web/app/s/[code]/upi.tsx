import { useState } from "react";

type Proof = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

async function loadCheckout() {
  if (window.Razorpay) return window.Razorpay;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.referrerPolicy = "no-referrer";
    script.onload = () => resolve();
    script.onerror = reject;
    document.head.appendChild(script);
  });
  if (!window.Razorpay) throw Error();
  return window.Razorpay;
}

export function Upi({
  code,
  attempt,
  shop,
  reference,
  ta = false,
  refresh,
}: {
  code: string;
  attempt?: string;
  shop?: string;
  reference: string;
  ta?: boolean;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function open() {
    if (
      busy ||
      !confirm(
        ta
          ? "சோதனை UPI முறைக்கு மாற்றினால் இந்த ஆர்டருக்கு ரொக்கமாகச் செலுத்த முடியாது. தொடரவா?"
          : "Switch to Razorpay test UPI? Cash collection will be locked for this order.",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    const base = "/public-menu/" + encodeURIComponent(code) + "?action=";
    const headers = { "Content-Type": "application/json" };
    function finish() {
      setBusy(false);
      setNotice(
        ta
          ? "நிலையைச் சரிபார்க்கவும். டோக்கன் வரும் வரை காத்திருக்கவும்."
          : "Check payment status. Wait for a verified token before collection.",
      );
      refresh();
    }
    try {
      const Checkout = await loadCheckout();
      const result = await fetch(
        shop
          ? "/merchant?action=upi&shop=" + encodeURIComponent(shop)
          : base + "upi",
        {
          method: "POST",
          headers,
          body: JSON.stringify({ reference, attempt }),
          cache: "no-store",
        },
      );
      if (!result.ok) throw Error();
      const { key, amount, order_id } = await result.json();
      const checkout = new Checkout({
        key,
        amount,
        order_id,
        currency: "INR",
        name: "BillKart · Test",
        description: "UPI · " + reference,
        config: {
          display: {
            blocks: { upi: { name: "UPI", instruments: [{ method: "upi" }] } },
            sequence: ["block.upi"],
            preferences: { show_default_blocks: false },
          },
        },
        modal: { ondismiss: finish },
        handler: async (proof: Proof) => {
          try {
            const {
              razorpay_order_id,
              razorpay_payment_id,
              razorpay_signature,
            } = proof;
            await fetch(base + "confirm", {
              method: "POST",
              headers,
              body: JSON.stringify({
                razorpay_order_id,
                razorpay_payment_id,
                razorpay_signature,
              }),
              cache: "no-store",
            });
          } catch {
            /* The server continues polling even if the browser loses its connection. */
          } finally {
            finish();
          }
        },
      });
      checkout.open();
    } catch {
      setBusy(false);
      setNotice(
        ta
          ? "UPI திறக்கவில்லை. ஆர்டர் நிலையைச் சரிபார்க்கவும்."
          : "Could not open UPI. Check order status before trying again.",
      );
      refresh();
    }
  }
  return (
    <>
      <button type="button" disabled={busy} onClick={open}>
        {busy
          ? "…"
          : ta
            ? "UPI சோதனை · Razorpay"
            : "Pay by UPI · Razorpay test"}
      </button>
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
