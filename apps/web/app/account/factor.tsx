import Image from "next/image";
import { useState } from "react";

export function Factor() {
  const [factor, setFactor] = useState<{ id: string; qr?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(form: FormData) {
    setBusy(true);
    setError("");
    try {
      if (!factor) {
        const res = await fetch("/auth/factor", {
          method: "POST",
          redirect: "error",
        });
        if (!res.ok) throw Error();
        setFactor(await res.json());
      } else {
        const res = await fetch("/auth/verify", {
          method: "POST",
          body: form,
          redirect: "error",
        });
        if (!res.ok) throw Error();
        location.replace("/account");
      }
    } catch {
      setError("Could not verify. Check your session and try a fresh code.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form action={submit}>
      {factor && (
        <>
          {factor.qr && (
            <>
              <p>
                Scan privately with your authenticator. Never share this QR.
              </p>
              <Image
                unoptimized
                width={210}
                height={210}
                alt="Private authenticator setup QR"
                src={factor.qr}
              />
            </>
          )}
          <input type="hidden" value={factor.id} name="id" />
          <label htmlFor="code">Authenticator code</label>
          <input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            required
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="btn secondary">
        {factor ? "Verify code" : "Set up or verify authenticator"}
      </button>
    </form>
  );
}
