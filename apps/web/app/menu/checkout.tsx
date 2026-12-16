import { useState, type FormEvent } from "react";

export type Rules = {
  revision: number;
  fee: number;
  minimum: number;
  percent: number;
  cap: number;
  daily: number;
};
const defaults = {
  revision: 0,
  fee: 0,
  minimum: 0,
  percent: 0,
  cap: 0,
  daily: 0,
};
const fields = [
  ["fee", "Parcel fee per order (₹)", 999999, true],
  ["percent", "Merchant-funded discount (%)", 100, false],
  ["minimum", "Minimum item subtotal (₹)", 99999999, true],
  ["cap", "Maximum discount per order (₹)", 99999999, true],
  ["daily", "Daily redemption limit", 100000, false],
] as const;

export function CheckoutRules({
  initial,
  onSaved,
}: {
  initial: Rules | null;
  onSaved: (r: Rules) => void;
}) {
  const [rules, update] = useState(initial ?? defaults);
  const [busy, working] = useState(false);
  const [message, report] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const next = { ...rules };
    for (const [key, label, max, money] of fields) {
      const raw = String(data.get(key) ?? "").trim();
      const [whole, part = ""] = raw.split(".");
      const n = money
        ? Number(whole) * 100 + Number(part.padEnd(2, "0"))
        : Number(raw);
      if (
        !(money ? /^[0-9]{1,6}(\.[0-9]{1,2})?$/ : /^[0-9]{1,6}$/).test(raw) ||
        n > max
      )
        return report(
          "Check " + label + ". Maximum " + (money ? max / 100 : max) + ".",
        );
      next[key] = n;
    }
    if (next.percent && (!next.cap || !next.daily))
      return report("Set both a maximum discount and a daily limit.");
    working(true);
    report("");
    try {
      const shop = new URLSearchParams(location.search).get("shop") ?? "";
      const res = await fetch(
        "/merchant?action=checkout&shop=" + encodeURIComponent(shop),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
        },
      );
      if (!res.ok)
        return report(
          res.status === 409
            ? "Settings changed. Reload before editing."
            : "Could not save checkout settings.",
        );
      const { revision } = await res.json();
      update({ ...next, revision });
      onSaved({ ...next, revision });
      report("Checkout settings saved.");
    } catch {
      report("Connection lost. Reload to check your settings.");
    } finally {
      working(false);
    }
  }
  return (
    <details className="qrSheet rulePanel">
      <summary>Parcel fee & offers</summary>
      <form onSubmit={submit}>
        <p>
          The discount applies automatically to items and extras before the
          parcel fee. Enter 0% to turn it off. Pending orders reserve a use
          until expiry. The limit resets at midnight IST.
        </p>
        <fieldset disabled={busy}>
          {fields.map(([key, label, , money]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                required
                inputMode={money ? "decimal" : "numeric"}
                defaultValue={
                  money ? (rules[key] / 100).toFixed(2) : rules[key]
                }
              />
            </label>
          ))}
          <button className="primary">
            {busy ? "Saving…" : "Save checkout settings"}
          </button>
        </fieldset>
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  );
}
