import { QRCodeSVG } from "qrcode.react";
import { useRef } from "react";
import { Download, Printer, QrCode } from "lucide-react";

export function ShopQR({
  shop,
  code,
  busy,
  share,
}: {
  shop: string;
  code: string | null;
  busy: boolean;
  share: (enabled: boolean) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const url = code ? window.location.origin + "/s/" + code : "";
  function download() {
    if (!svg.current) return;
    const xml = new XMLSerializer().serializeToString(svg.current);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
    link.download = "billkart-menu.svg";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <details className="qrSheet">
      <summary>
        <QrCode size={20} />
        Customer menu QR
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
          <div className="qrPoster">
            <strong>BillKart</strong>
            <h2>{shop}</h2>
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
            <button
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    "Disable this link? Existing prints will stop working. Re-enabling creates a new QR.",
                  )
                )
                  share(false);
              }}
            >
              Disable link
            </button>
          </div>
        </>
      )}
    </details>
  );
}
