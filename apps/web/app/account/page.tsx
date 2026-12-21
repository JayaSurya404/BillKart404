"use client";
import { useEffect, useState } from "react";
import { useShops } from "../workspace";
import { Store, ShieldCheck, ChevronRight, Eye, LogOut } from "lucide-react";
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
  const shops = useShops(!!profile);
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
    <main className="profilePage">
      <header>
        <Link href="/">
          <Brand />
        </Link>
        <Link href="/shops">Dashboard →</Link>
      </header>
      <div className="profileHero">
        <div>
          <small>PERSONAL WORKSPACE</small>
          <h1>My account</h1>
          {profile && <div>{profile.email}</div>}
        </div>
        {profile && (
          <Link className="btn small" href="/shops">
            Merchant dashboard <ChevronRight size={17} />
          </Link>
        )}
      </div>
      {profile ? (
        <div className="profileGrid">
          <div>
            <section>
              <h2>
                <Store /> My shops
              </h2>
              {profile.memberships.length ? (
                profile.memberships.map((m) => {
                  const shop = shops?.find((x) => x.id === m.shop_id);
                  return (
                    <Link
                      className="member"
                      key={m.shop_id}
                      href={"/shops?shop=" + encodeURIComponent(m.shop_id)}
                    >
                      <span>
                        {shop?.name ?? (shops ? "Open shop" : "Loading shop…")}
                      </span>
                      <small>{m.role}</small>
                      <ChevronRight size={17} />
                    </Link>
                  );
                })
              ) : (
                <>
                  <p>No shop assigned yet.</p>
                  <Link className="member" href="/shops">
                    Set up or join a shop <ChevronRight />
                  </Link>
                </>
              )}
            </section>
            <section>
              <h2>
                <Eye /> Privacy
              </h2>
              <p>Review saved visits and manage what you share with shops.</p>
              <Link className="member" href="/my-privacy">
                My visits &amp; privacy <ChevronRight size={17} />
              </Link>
            </section>
          </div>
          <section>
            <h2>
              <ShieldCheck /> Security
            </h2>
            {profile.mfa ? (
              <p>Authenticator verified</p>
            ) : (
              <>
                <p>Verify your identity for protected actions.</p>
                <Factor />
              </>
            )}
            <details>
              <summary>Account ID</summary>
              <code>{profile.id}</code>
            </details>
            <form method="post" action="/auth/refresh">
              <button className="btn secondary">Refresh session</button>
            </form>
          </section>
        </div>
      ) : (
        <p role="status">
          {error
            ? "Account verification unavailable. Please retry."
            : "Checking your session…"}
        </p>
      )}
      <form action="/auth/logout" method="post">
        <button className="btn secondary">
          <LogOut size={17} />
          Sign out
        </button>
      </form>
    </main>
  );
}
