"use client";
import { useState, useEffect } from "react";
const web = process.env.NEXT_PUBLIC_WEB_ORIGIN ?? "http://127.0.0.1:3000";
export default function Page() {
  const [status, setStatus] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/access", {
      cache: "no-store",
      signal: controller.signal,
      redirect: "error",
    })
      .then((res) => setStatus(res.status))
      .catch(() => {
        if (!controller.signal.aborted) setStatus(503);
      });
    return () => controller.abort();
  }, []);
  if (!status) return <main role="status">Checking administrator access…</main>;
  const message =
    status === 200
      ? "Administrator verified"
      : status === 401
        ? "Sign in required"
        : status === 403
          ? "Administrator access required"
          : "Verification unavailable";
  return (
    <main style={{ maxWidth: 540, margin: "14vh auto", padding: 32 }}>
      <strong style={{ color: "#006950" }}>BillKart / Admin</strong>
      <h1>{message}</h1>
      <p>
        {status === 200
          ? "Your administrator role and second factor are confirmed for this session."
          : status === 403
            ? "Access requires both a local administrator assignment and a verified authenticator."
            : status === 401
              ? "Sign in on this device, verify your authenticator, then reopen this page."
              : "Please retry after the authentication service recovers."}
      </p>
      {status === 200 && (
        <p>
          <a href={web + "/operations"}>Platform dashboard</a> ·{" "}
          <a href={web + "/plans"}>Manage subscription plans</a>
        </p>
      )}
      <a
        style={{ color: "#006950" }}
        href={web + (status === 401 ? "/login" : "/account")}
      >
        {status === 401 ? "Sign in" : "Open account"}
      </a>
    </main>
  );
}
