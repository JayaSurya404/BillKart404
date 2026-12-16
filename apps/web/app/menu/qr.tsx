import { QRCodeSVG } from "qrcode.react";
import { useRef, useState } from "react";
import { Download, Printer, QrCode } from "lucide-react";

export type Desk = { label: string; code: string };
export type Change = {
  menu_code: string;
  action: "create" | "replace" | "revoke";
  code?: string;
  label?: string;
};
export function ShopQR({
  counters,
  manage,
  shop,
  code,
  busy,
  share,
}: {
  counters: Desk[];
  manage: (change: Change) => Promise<Desk[] | undefined>;
  shop: string;
  code: string | null;
  busy: boolean;
  share: (enabled: boolean) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [selected, select] = useState("");
  const [label, setLabel] = useState("");
  const desk = counters.find((c) => c.code === selected);
  const url = code ? window.location.origin + "/s/" + (desk?.code ?? code) : "";
  async function change(action: Change["action"]) {
    if (!code || busy) return;
    if (
      action !== "create" &&
      (!desk ||
        !confirm(
          "Stop the printed QR for " +
            desk.label +
            "? Existing orders will keep their original counter.",
        ))
    )
      return;
    const name = label.trim() || desk?.label;
    const updated = await manage({
      action,
      menu_code: code,
      code: action === "create" ? undefined : desk?.code,
      label: action === "revoke" ? undefined : name,
    });
    if (updated) {
      select(
        action === "revoke"
          ? ""
          : (updated.find((c) => c.label === name)?.code ?? ""),
      );
      setLabel("");
    }
  }
  function download() {
    if (!svg.current) return;
    const xml = new XMLSerializer().serializeToString(svg.current);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
    link.download = desk
      ? "billkart-counter-" + desk.code.slice(0, 8) + ".svg"
      : "billkart-menu.svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <details className="qrSheet">
      <summary>
        <QrCode size={20} />
        Customer menu & counter QRs
      </summary>
      {!code ? (
        <>
          <p>
            Anyone with the link can see your shop name, current status and
            listed products. This local preview works on this computer only.
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => share(true)}
          >
            Enable menu link
          </button>
        </>
      ) : (
        <>
          <div className="counterTools">
            <label>
              QR to print
              <select
                disabled={busy}
                value={desk?.code ?? ""}
                onChange={(e) => {
                  select(e.target.value);
                  setLabel("");
                }}
              >
                <option value="">Main shop menu</option>
                {counters.map((c) => (
                  <option key={c.code} value={c.code}>
                    Counter · {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Counter name
              <input
                maxLength={48}
                placeholder={desk?.label ?? "e.g. Parcel pickup"}
                value={label}
                disabled={busy}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <div className="actions">
              <button
                disabled={busy || !label.trim()}
                onClick={() => change("create")}
              >
                Add counter
              </button>
              {desk && (
                <>
                  <button disabled={busy} onClick={() => change("replace")}>
                    Replace QR
                  </button>
                  <button disabled={busy} onClick={() => change("revoke")}>
                    Revoke counter
                  </button>
                </>
              )}
            </div>
            <small>
              {desk
                ? "Replace QR issues a new code. Leave the name empty to keep it."
                : "Each counter has its own QR. Guests see its name on the menu and receipt."}
            </small>
          </div>
          <div className="qrPoster">
            <strong>BillKart</strong>
            <h2>{shop}</h2>
            {desk && <b>Counter · {desk.label}</b>}
            <QRCodeSVG
              ref={svg}
              value={url}
              size={280}
              marginSize={4}
              level="M"
              title="Customer menu QR"
            />
            <b>Scan for menu</b>
            <span lang="ta">மெனுவைப் பார்க்க ஸ்கேன் செய்யவும்</span>
            <small>Local preview · This computer only</small>
          </div>
          <div className="actions">
            <a href={url} target="_blank" rel="noreferrer">
              Open customer menu ↗
            </a>
            <button onClick={download}>
              <Download size={16} />
              Download SVG
            </button>
            <button onClick={() => window.print()}>
              <Printer size={16} />
              Print
            </button>
            {!desk && (
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "Disable the menu and ALL counter links? Existing prints will stop working. Re-enabling creates a new menu QR.",
                    )
                  )
                    share(false);
                }}
              >
                Disable all links
              </button>
            )}
          </div>
        </>
      )}
    </details>
  );
}
