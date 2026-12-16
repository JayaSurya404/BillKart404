import { useState } from "react";

export type Inventory = { units: number | null; revision: number };
export function Stock({
  id,
  name,
  initial: stock,
  onSaved,
}: {
  id: string;
  name: string;
  initial?: Inventory;
  onSaved: (value: Inventory) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, report] = useState("");
  return (
    <details className="stockEditor">
      <summary>
        Stock · {stock?.units == null ? "Unlimited" : stock.units + " on hand"}
      </summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const raw = String(
            new FormData(e.currentTarget).get("units") ?? "",
          ).trim();
          if (raw && !/^\d{1,6}$/.test(raw))
            return report("Enter whole units up to 999999.");
          setBusy(true);
          report("");
          try {
            const shop = new URLSearchParams(location.search).get("shop") ?? "";
            const result = await fetch(
              "/merchant?action=stock&shop=" + encodeURIComponent(shop),
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  id,
                  revision: stock?.revision ?? 0,
                  units: raw ? Number(raw) : null,
                }),
              },
            );
            if (!result.ok)
              return report(
                "Reload stock. Include all reserved units before saving.",
              );
            onSaved(await result.json());
            report("Stock saved.");
          } catch {
            report("Connection lost. Reload before editing.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          On hand, including reserved units
          <input
            aria-label={"Stock for " + name}
            name="units"
            inputMode="numeric"
            disabled={busy}
            maxLength={6}
            defaultValue={stock?.units ?? ""}
          />
        </label>
        <small>Enter 0 for sold out. Leave blank for unlimited.</small>
        <button disabled={busy} className="variant">
          Save stock
        </button>
        <small role="status">{message}</small>
      </form>
    </details>
  );
}
