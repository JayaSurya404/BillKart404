"use client";
import { useEffect, useState } from "react";
import { Brand } from "../brand";
import { Factor } from "./factor";
import Link from "next/link";
type Profile = {
  id: string;
  mfa: boolean;
  email: string;
  memberships: { shop_id: string; role: string }[];
};
export default function Account() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch("/auth/session", {
          redirect: "error",
          cache: "no-store",
          signal: controller.signal,
        });
        if (res.status === 401) {
          location.replace("/login");
          return;
        }
        if (!res.ok) throw Error();
        setProfile(await res.json());
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    load();
    return () => controller.abort();
  }, []);
  return (
    <main className="center">
      <article className="auth">
        <Brand />
        <h1>My account</h1>
        {profile ? (
          <>
            <p>Signed in as {profile.email}</p>
            <Link className="btn secondary" href="/my-privacy">
              My visits &amp; privacy
            </Link>
            <Link className="btn" href="/shops">
              Merchant dashboard
            </Link>
            <details>
              <summary>Account ID</summary>
              <code>{profile.id}</code>
            </details>
            {profile.mfa ? <p>Authenticator verified</p> : <Factor />}
            {profile.memberships.length ? (
              profile.memberships.map((m) => (
                <p key={m.shop_id}>
                  {m.shop_id} · {m.role}
                </p>
              ))
            ) : (
              <p>No shop assigned yet.</p>
            )}
            <form method="post" action="/auth/refresh">
              <button className="btn secondary">Refresh session</button>
            </form>
          </>
        ) : (
          <p role="status">
            {error
              ? "Account verification unavailable. Please retry."
              : "Checking your session…"}
          </p>
        )}
        <form action="/auth/logout" method="post">
          <button className="btn">Sign out</button>
        </form>
      </article>
    </main>
  );
}
