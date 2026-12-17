"use client";
import { useState } from "react";
import Link from "next/link";

export async function privacy<T>(body: object): Promise<T> {
  const res = await fetch("/public-menu/privacy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw Error(String(res.status));
  return res.json();
}
export function Visit({
  code,
  attempt,
  ta,
}: {
  code: string;
  attempt: string;
  ta: boolean;
}) {
  const [mode, set] = useState("idle");
  return (
    <details>
      <summary>
        {ta ? "வருகையைச் சேமிக்க விருப்பமா?" : "Save this visit? (optional)"}
      </summary>
      <p>
        {ta
          ? "உள்நுழைந்த கணக்கில் இந்த வருகையை மட்டும் சேமிக்கலாம். கடைக்கு வருகை எண்ணிக்கையும் கடைசித் தேதியும் தெரியும். 90 நாட்களில் நீக்கப்படும். விளம்பர அனுமதி தனி."
          : "Save only this visit to your signed-in account for 90 days. The shop sees a masked profile, visit count and latest visit. Offers require separate permission."}
      </p>
      {mode === "saved" ? (
        <p role="status">{ta ? "சேமிக்கப்பட்டது" : "Visit saved"}</p>
      ) : (
        <button
          type="button"
          disabled={mode === "busy"}
          onClick={async () => {
            set("busy");
            try {
              await privacy({
                action: "visit",
                code,
                attempt,
                consent: "visits-v1",
              });
              set("saved");
            } catch (e) {
              set(
                e instanceof Error && e.message === "401" ? "login" : "error",
              );
            }
          }}
        >
          {ta ? "ஒப்புக்கொண்டு சேமி" : "I agree · Save this visit"}
        </button>
      )}
      {mode === "login" && (
        <p>
          <Link href="/login" target="_blank" rel="noopener">
            {ta
              ? "உள்நுழைந்து மீண்டும் முயலவும்"
              : "Sign in in a new tab, then retry here"}
          </Link>
        </p>
      )}
      {mode === "error" && (
        <p role="alert">
          {ta
            ? "சேமிக்க முடியவில்லை"
            : "Unable to save. Use the original browser within 24 hours."}
        </p>
      )}
      <p>
        <Link href="/my-privacy">
          {ta ? "தனியுரிமை அமைப்புகள்" : "Manage visits and privacy"}
        </Link>
      </p>
    </details>
  );
}
