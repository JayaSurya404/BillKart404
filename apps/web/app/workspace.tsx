"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ChevronRight,
  CircleUserRound,
  LayoutDashboard,
  Megaphone,
  CreditCard,
  Store,
  Menu,
  X,
} from "lucide-react";
import { Navigation } from "./shops/navigation";
import { Brand } from "./brand";
import "./shops/dashboard.css";
import "./workspace.css";

type Shop = { id: string; name: string; role: string; profile?: boolean };
export function useShops(enabled = true) {
  const [shops, set] = useState<Shop[]>();
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    fetch("/merchant", {
      cache: "no-store",
      signal: abort.signal,
      redirect: "error",
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((rows) => {
        if (!abort.signal.aborted)
          set(
            rows.map(({ id, name, role, profile }: Shop) => ({
              id,
              name,
              role,
              profile: !!profile,
            })),
          );
      })
      .catch(() => {
        if (!abort.signal.aborted) set([]);
      });
    return () => abort.abort();
  }, [enabled]);
  return shops;
}
const adminLinks = [
  ["operations", "Platform overview", LayoutDashboard],
  ["plans", "Subscription plans", CreditCard],
  ["campaign-review", "Campaign review", Megaphone],
  ["sponsorships", "Sponsorships", Store],
] as const;
export function Workspace({
  page,
  children,
  shopId,
}: {
  page: string;
  children: ReactNode;
  shopId?: string;
}) {
  const router = useRouter();
  const admin = adminLinks.some(([path]) => path === page);
  const [expanded, toggle] = useState(false);
  const shops = useShops(!admin);
  const selected =
    shopId ?? (shops ? new URLSearchParams(location.search).get("shop") : null);
  const shop = shops?.find((x) => x.id === selected);
  const dashboard = shop
    ? "/shops?shop=" + encodeURIComponent(shop.id)
    : "/shops";
  return (
    <div
      className={"dashboard suite suite-" + page + (admin ? " adminSuite" : "")}
    >
      {admin ? (
        <>
          <header className="dashMobile">
            <Brand />
            <button
              type="button"
              aria-label={expanded ? "Close navigation" : "Open navigation"}
              aria-controls="platformNav"
              aria-expanded={expanded}
              onClick={() => toggle(!expanded)}
            >
              {expanded ? <X /> : <Menu />}
            </button>
          </header>
          <div
            id="platformNav"
            className={"dashSide" + (expanded ? " expanded" : "")}
          >
            <Link className="dashBrand" href="/">
              <Brand />
            </Link>
            <nav aria-label="Platform navigation">
              <small>Administration</small>
              {adminLinks.map(([path, label, Icon]) => (
                <Link
                  key={path}
                  href={"/" + path}
                  aria-current={page === path ? "page" : undefined}
                >
                  <Icon size={18} />
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        </>
      ) : (
        <Navigation
          list={shops}
          current={shop}
          panel={page}
          busy={false}
          expanded={expanded}
          toggle={toggle}
          navigate={(view, item = shop) => {
            const params = new URLSearchParams({ view });
            if (item) params.set("shop", item.id);
            router.push("/shops?" + params);
          }}
        />
      )}
      <div className="suiteBody">
        <div className="suiteTrail">
          <Link href={admin ? "/operations" : dashboard}>
            {admin ? "Platform" : "Dashboard"}
          </Link>
          <ChevronRight size={15} />
          <span>
            {admin ? "Administration" : (shop?.name ?? "Merchant workspace")}
          </span>
          <Link href="/account" aria-label="My account">
            <CircleUserRound size={19} />
            <span>Account</span>
          </Link>
        </div>
        {children}
      </div>
    </div>
  );
}
