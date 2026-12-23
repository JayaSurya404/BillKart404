"use client";
import Link from "next/link";
import {
  Menu,
  X,
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  ChefHat,
  QrCode,
  Wallet,
  Contact,
  Megaphone,
  MessageSquare,
  CreditCard,
  Settings,
  Plus,
  CircleUserRound,
  Store,
  ReceiptText,
  Users,
} from "lucide-react";
import { InstallAction } from "../install";
import { Brand } from "../brand";

type Shop = { id: string; name: string; role: string; profile?: unknown };
export function Navigation<T extends Shop>({
  panel,
  current,
  list,
  busy,
  expanded,
  toggle,
  navigate,
  leave,
}: {
  panel: string;
  current?: T;
  list?: T[];
  busy: boolean;
  expanded: boolean;
  toggle: (open: boolean) => void;
  navigate: (
    panel: "overview" | "settings" | "staff" | "new",
    shop?: T,
  ) => void;
  leave?: (event: React.MouseEvent) => void;
}) {
  const owner = !!current?.profile;
  const counter =
    owner || current?.role === "manager" || current?.role === "cashier";
  const queue = counter || current?.role === "kitchen";
  const target = "?shop=" + encodeURIComponent(current?.id ?? "");
  function tab(
    id: "overview" | "settings" | "staff",
    label: string,
    Icon: typeof Store,
  ) {
    return (
      <button
        type="button"
        disabled={busy}
        aria-current={panel === id ? "page" : undefined}
        onClick={() => {
          if (id !== panel) navigate(id);
          else toggle(false);
        }}
      >
        <Icon size={19} />
        {label}
      </button>
    );
  }
  function go(path: string, label: string, Icon: typeof Store) {
    return (
      <Link
        aria-current={panel === path ? "page" : undefined}
        onClick={leave}
        href={
          path === "counter" ? "/counter/" + current?.id : "/" + path + target
        }
      >
        <Icon size={19} />
        {label}
      </Link>
    );
  }
  return (
    <>
      <header className="dashMobile">
        <Link onClick={leave} href="/">
          <Brand />
        </Link>
        <button
          type="button"
          aria-label={expanded ? "Close navigation" : "Open navigation"}
          aria-controls="shopNav"
          aria-expanded={expanded}
          onClick={() => toggle(!expanded)}
        >
          {expanded ? <X /> : <Menu />}
        </button>
      </header>
      <div className={"dashSide" + (expanded ? " expanded" : "")} id="shopNav">
        <Link className="dashBrand" onClick={leave} href="/">
          <Brand />
        </Link>
        {list && (
          <>
            {list.length > 0 && (
              <label className="shopPicker">
                <Store size={20} />
                <select
                  value={current?.id ?? ""}
                  aria-label="Switch shop"
                  disabled={busy}
                  onChange={(e) => {
                    const item = list.find((x) => x.id === e.target.value);
                    if (item) navigate("overview", item);
                  }}
                >
                  {!current && (
                    <option value="" disabled>
                      Select a shop
                    </option>
                  )}
                  {list.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.role}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </label>
            )}
            <nav aria-label="Merchant navigation">
              {current && (
                <>
                  <small>Workspace</small>
                  {tab("overview", "Dashboard", LayoutDashboard)}
                  {counter && go("counter", "Counter billing", ReceiptText)}
                  {owner && go("billing", "Billing & services", ReceiptText)}
                  {queue && go("kitchen", "Kitchen queue", ChefHat)}
                  {owner && go("menu", "Products & QR", QrCode)}
                  {(owner || current.role === "accountant") &&
                    go("finance", "Finance", Wallet)}
                  {owner && (
                    <>
                      <small>Business</small>
                      {go("customers", "Customers", Contact)}
                      {go("campaigns", "Campaigns", Megaphone)}
                      {go("whatsapp", "WhatsApp", MessageSquare)}
                      {go("subscription", "Subscription", CreditCard)}
                    </>
                  )}
                </>
              )}
              <small>Manage</small>
              {(owner || (!current && !list.length)) &&
                tab(
                  "settings",
                  current ? "Shop settings" : "Shop setup",
                  Settings,
                )}
              {tab("staff", owner ? "Staff access" : "Join a shop", Users)}
              {list.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  aria-current={
                    !current && panel === "settings" ? "page" : undefined
                  }
                  onClick={() => {
                    if (!current && panel === "settings") toggle(false);
                    else navigate("new");
                  }}
                >
                  <Plus size={19} /> New shop
                </button>
              )}
              <InstallAction />
            </nav>
          </>
        )}
        <Link className="dashAccount" onClick={leave} href="/account">
          <CircleUserRound size={20} />
          My account <ChevronRight size={15} />
        </Link>
      </div>
    </>
  );
}
