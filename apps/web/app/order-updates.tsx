"use client";
import { useState } from "react";
type Result = {
  available: boolean;
  order?: {
    confirmed?: boolean;
    stopped?: boolean;
    pending?: boolean;
    updates?: { receipt?: string; ready?: string };
  };
  number?: string;
  message?: string;
};
export function OrderUpdates({
  code,
  attempt,
  ta,
}: {
  code: string;
  attempt: string;
  ta: boolean;
}) {
  const [data, set] = useState<Result>(),
    [error, fail] = useState(false),
    [busy, wait] = useState(false);
  const label = (en: string, tamil: string) => (ta ? tamil : en);
  async function load(action: string) {
    wait(true);
    fail(false);
    try {
      const res = await fetch("/public-menu/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          action,
          code,
          attempt,
          consent: action === "request" ? "order-updates-v1" : undefined,
        }),
      });
      if (!res.ok) throw Error();
      set(await res.json());
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  const order = data?.order;
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !data && !busy) void load("status");
      }}
    >
      <summary>
        {label(
          "WhatsApp order updates (optional)",
          "WhatsApp ஆர்டர் தகவல்கள் (விருப்பம்)",
        )}
      </summary>
      <p>
        {label(
          "Get a paid receipt and pickup alert in English for this order only. No offers. BillKart uses your WhatsApp number for up to 24 hours. Reply STOP to stop all order updates.",
          "இந்த ஆர்டருக்கான ரசீது, தயாரான தகவல் மட்டும் ஆங்கிலத்தில் வரும். விளம்பரங்கள் இல்லை. WhatsApp எண்ணை 24 மணி நேரம் வரை பயன்படுத்துவோம். நிறுத்த STOP என அனுப்பவும்.",
        )}
      </p>
      {busy && <p role="status">{label("Checking…", "சரிபார்க்கிறோம்…")}</p>}
      {error && (
        <p role="alert">
          {label(
            "Could not verify updates. Check again.",
            "மீண்டும் முயற்சிக்கவும்.",
          )}
        </p>
      )}
      {order?.stopped ? (
        <p>{label("Updates stopped", "தகவல்கள் நிறுத்தப்பட்டன")}</p>
      ) : (
        <>
          {order?.confirmed ? (
            <p role="status">
              {label("Receipt", "ரசீது")} · {order.updates?.receipt} /{" "}
              {label("Pickup", "ஆர்டர்")} · {order.updates?.ready}
            </p>
          ) : data?.available ? (
            <>
              {data.message && data.number ? (
                <>
                  <p>
                    {label(
                      "Send this private code to BillKart on WhatsApp within 10 minutes. Do not forward it.",
                      "10 நிமிடங்களில் இந்தத் தனிப்பட்ட குறியீட்டை BillKart WhatsApp எண்ணுக்கு அனுப்பவும். பகிர வேண்டாம்.",
                    )}
                  </p>
                  <p style={{ overflowWrap: "anywhere" }}>
                    <code>{data.message}</code>
                  </p>
                  <a
                    target="_blank"
                    rel="noreferrer"
                    href={
                      "https://wa.me/" +
                      data.number +
                      "?text=" +
                      encodeURIComponent(data.message)
                    }
                  >
                    {label(
                      "Open WhatsApp and send code",
                      "WhatsApp திறந்து குறியீட்டை அனுப்பு",
                    )}
                  </a>
                </>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => load("request")}
                >
                  {order?.pending
                    ? label("Replace code", "புதிய குறியீடு")
                    : label("I agree · Get code", "சம்மதம் · குறியீடு பெறுக")}
                </button>
              )}
            </>
          ) : (
            data && (
              <p>
                {label(
                  "WhatsApp is unavailable. Your receipt stays here.",
                  "WhatsApp தற்போது இல்லை. உங்கள் ரசீது இங்கே உள்ளது.",
                )}
              </p>
            )
          )}
          {(order?.confirmed || order?.pending || data?.message) && (
            <button type="button" disabled={busy} onClick={() => load("stop")}>
              {label("Stop this order’s updates", "தகவல்களை நிறுத்து")}
            </button>
          )}
        </>
      )}
      <button type="button" disabled={busy} onClick={() => load("status")}>
        {label("Check updates", "நிலையைச் சரிபார்")}
      </button>
    </details>
  );
}
