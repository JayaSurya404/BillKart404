"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Overview } from "./overview";
import { Shopfront } from "./shopfront";
import {
  ArrowLeft,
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
  CreditCard,
  Settings,
  Plus,
  CircleUserRound,
  Store,
  Clock3,
  ReceiptText,
  Users,
} from "lucide-react";
import { Brand } from "../brand";
import "./shops.css";
import "./dashboard.css";
import { Counter } from "./counter";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const categories = [
  "Tea & coffee",
  "Tiffin",
  "Fast food",
  "Juice & ice cream",
  "Bakery",
  "Grocery",
  "Service",
  "Other",
];
const modes = ["Quick serve", "Retail", "Service"];
const initial = {
  id: "",
  revision: 0,
  name: "",
  address: "",
  pin: "",
  phone: "",
  mode: modes[0],
  category: categories[0],
  language: "Both",
  tax: "Unregistered",
  gstin: "",
  days: [0, 1, 2, 3, 4, 5, 6],
  opens: "07:00",
  closes: "21:00",
  reset: "00:00",
  paused: false,
};
type Profile = typeof initial;
type Entry = {
  id: string;
  staffRef?: string;
  role: string;
  name: string;
  profile?: Profile;
  verification?: string;
  open?: boolean;
};
async function call(data?: object, action = "") {
  const res = await fetch("/merchant" + (action ? "?action=" + action : ""), {
    method: data ? "POST" : "GET",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (res.status === 401) location.replace("/login");
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "Settings changed. Reload before saving again."
        : res.status === 403
          ? "Check the invitation, email and shop permissions."
          : res.status === 422
            ? "Check all details, including hours, days and GSTIN."
            : "Could not reach the service. Please retry.",
    );
  return res.json();
}
type Grant = {
  id: string;
  hint: string | null;
  role: string;
  pending: boolean;
  expires: string | null;
};

function StaffList({
  shop,
  clearCode,
}: {
  shop: Entry;
  clearCode: () => void;
}) {
  const [rows, setRows] = useState<Grant[]>();
  const [revision, refresh] = useState(0);
  const [status, notify] = useState("");
  const [confirming, setConfirming] = useState<string>();
  const [working, setWorking] = useState(false);
  useEffect(() => {
    let active = true;
    call({ action: "list", id: shop.id }, "staff")
      .then((items: Grant[]) => {
        if (active) setRows(items);
      })
      .catch(() => {
        if (active)
          notify("Could not load staff. Check ownership and refresh.");
      });
    return () => {
      active = false;
    };
  }, [shop.id, revision]);

  async function remove(row: Grant) {
    if (working || confirming !== row.id) return;
    setConfirming(undefined);
    setWorking(true);
    notify("");
    try {
      const result = await call(
        {
          action: row.pending ? "cancel" : "revoke",
          id: shop.id,
          access: row.id,
        },
        "staff",
      );
      setRows(result);
      clearCode();
      notify(row.pending ? "Invitation cancelled." : "Staff access removed.");
    } catch {
      setRows(undefined);
      notify("Could not confirm the change. Refresh to check access.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="staffList" aria-busy={working}>
      <h3>Manage access</h3>
      <p role="status">
        {status ||
          (!rows
            ? "Loading staff…"
            : rows.length === 0
              ? "No staff or pending invites."
              : "For active staff, check the reference under Your shops on their device.")}
      </p>
      {rows?.map((row) => (
        <div className="staffRow" key={row.id}>
          <strong>
            {row.hint ?? "Staff"} · {row.role}
          </strong>
          <p>
            {row.pending ? "Pending" : "Active"} ·{" "}
            <code>{row.id.slice(0, 8)}</code>
          </p>
          {row.expires && (
            <p>
              Expires{" "}
              {new Date(row.expires).toLocaleString("en-IN", {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "Asia/Kolkata",
              })}{" "}
              IST
            </p>
          )}
          {confirming === row.id ? (
            <div role="group" aria-label="Confirm staff change">
              <p role="alert">
                {row.pending
                  ? "Cancel this invitation for " +
                    shop.name +
                    "? The code will stop working."
                  : "Remove access to " +
                    shop.name +
                    "? This person will need a fresh invitation to return. Other shops are unaffected."}
              </p>
              <button type="button" onClick={() => setConfirming(undefined)}>
                {row.pending ? "Keep invitation" : "Keep access"}
              </button>
              <button
                type="button"
                className="removeStaff"
                onClick={() => remove(row)}
              >
                {row.pending ? "Confirm cancellation" : "Confirm removal"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="removeStaff"
              disabled={working}
              onClick={() => {
                notify("");
                setConfirming(row.id);
              }}
            >
              {row.pending ? "Cancel invitation" : "Remove access"}
            </button>
          )}
        </div>
      ))}
      <button
        type="button"
        disabled={working || (!rows && !status)}
        onClick={() => {
          setRows(undefined);
          setConfirming(undefined);
          notify("");
          refresh((v) => v + 1);
        }}
      >
        Refresh staff
      </button>
    </div>
  );
}

type Panel = "overview" | "settings" | "staff";
export default function Shops() {
  const [panel, setPanel] = useState<Panel>("overview");
  const [expanded, toggle] = useState(false);
  const [list, setList] = useState<Entry[]>();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [inviteRevision, bumpInvites] = useState(0);
  const [dirty, setDirty] = useState(false);
  const current = list?.find((item) => item.id === form.id);
  function select(item?: Entry) {
    if (item) {
      try {
        sessionStorage.setItem("billkart.activeShop", item.id);
      } catch {
        /* No persistence required. */
      }
    }
    setForm(
      item?.profile ?? { ...initial, id: item?.id ?? crypto.randomUUID() },
    );
    setCode("");
    setMessage("");
    setDirty(false);
  }
  useEffect(() => {
    let active = true;
    call()
      .then((entries: Entry[]) => {
        if (active) {
          setList(entries);
          let preferred: string | null = null;
          try {
            preferred = sessionStorage.getItem("billkart.activeShop");
          } catch {
            /* Storage may be disabled. */
          }
          select(
            entries.find((x) => x.id === preferred) ??
              entries.find((x) => x.profile) ??
              entries[0],
          );
          if (!entries.length) setPanel("settings");
        }
      })
      .catch(() => {
        if (active) setMessage("Could not load your shops. Refresh to retry.");
      });
    return () => {
      active = false;
    };
  }, []);
  function change(values: Partial<Profile>) {
    setDirty(true);
    setMessage("");
    setForm({ ...form, ...values });
  }
  async function submit(event: FormEvent<HTMLFormElement>, action = "") {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setMessage("");
    setCode("");
    try {
      if (action === "invite") {
        const result = await call({ ...fields, id: form.id }, "invite");
        setCode(result.code);
        bumpInvites((v) => v + 1);
      } else {
        const result = await call(action ? fields : form, action);
        if (!action) setForm({ ...form, revision: result.revision });
        const entries: Entry[] = await call();
        setList(entries);
        const selected =
          (action === "join"
            ? entries.find((item) => !list?.some((x) => x.id === item.id))
            : undefined) ??
          entries.find((item) => item.id === form.id) ??
          entries[0];
        select(selected);
        setPanel(selected ? "overview" : "settings");
        setMessage(action ? "Staff membership added." : "Shop saved.");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function choice(
    label: string,
    key: "category" | "mode" | "tax" | "language",
    values: string[],
  ) {
    return (
      <label>
        {label}
        <select
          value={form[key]}
          onChange={(e) => {
            const v = e.target.value;
            const patch: Partial<Profile> = { [key]: v };
            if (key === "category")
              patch.mode =
                v === "Service"
                  ? modes[2]
                  : ["Bakery", "Grocery"].includes(v)
                    ? modes[1]
                    : modes[0];
            if (key === "tax" && v === "Unregistered") patch.gstin = "";
            change(patch);
          }}
        >
          {values.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
    );
  }
  const owner = !!current?.profile;
  const counter =
    owner || current?.role === "manager" || current?.role === "cashier";
  const queue = counter || current?.role === "kitchen";
  const target = "?shop=" + encodeURIComponent(current?.id ?? "");
  function discard() {
    return !dirty || confirm("Discard unsaved changes?");
  }
  function navigate(next: Panel, item = current) {
    if (busy || !discard()) return;
    select(item);
    setPanel(next);
    toggle(false);
    window.scrollTo(0, 0);
  }
  function leave(event: React.MouseEvent) {
    if (busy || !discard()) event.preventDefault();
  }
  function tab(id: Panel, label: string, Icon: typeof Store) {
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
      <Link onClick={leave} href={"/" + path + target}>
        <Icon size={19} />
        {label}
      </Link>
    );
  }
  return (
    <div className="merchant dashboard">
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
                      {go("subscription", "Subscription", CreditCard)}
                    </>
                  )}
                </>
              )}
              <small>Manage</small>
              {(owner || !current) &&
                tab(
                  "settings",
                  current ? "Shop settings" : "Shop setup",
                  Settings,
                )}
              {tab("staff", owner ? "Staff access" : "Join a shop", Users)}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (discard()) {
                    select();
                    setPanel("settings");
                    toggle(false);
                    window.scrollTo(0, 0);
                  }
                }}
              >
                <Plus size={19} />
                New shop
              </button>
            </nav>
          </>
        )}
        <Link className="dashAccount" onClick={leave} href="/account">
          <CircleUserRound size={20} />
          My account <ChevronRight size={15} />
        </Link>
      </div>
      <main className="workspace dashMain">
        {!list ? (
          <div className="dashState" role="status">
            {message || "Loading your shops…"}
            {message && (
              <button onClick={() => location.reload()}>Retry</button>
            )}
          </div>
        ) : (
          <>
            <div className="dashHeading dashTop">
              <h1>
                {panel === "overview"
                  ? "Dashboard"
                  : panel === "staff"
                    ? owner
                      ? "Staff access"
                      : "Join a shop"
                    : current
                      ? "Shop settings"
                      : "Set up your shop"}
              </h1>
              {current && panel !== "overview" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => navigate("overview")}
                >
                  <ArrowLeft size={16} /> Dashboard
                </button>
              ) : (
                <Link onClick={leave} href="/account">
                  <CircleUserRound size={20} />
                  Account
                </Link>
              )}
            </div>
            {panel === "overview" && current && (
              <>
                <div className="dashBanner">
                  <div className="dashKicker">
                    <Store size={17} />
                    {current.role}
                    {current.profile && (
                      <span>
                        {current.profile.category} · {current.profile.mode}
                      </span>
                    )}
                  </div>
                  <h2>{current.name}</h2>
                  {current.profile ? (
                    <div className="dashHours">
                      <span className={current.open ? "isOpen" : ""}>
                        {current.profile.paused
                          ? "Orders paused"
                          : current.open
                            ? "Open by schedule"
                            : "Closed by schedule"}
                      </span>
                      <Clock3 size={15} />
                      {current.profile.opens} – {current.profile.closes} IST
                    </div>
                  ) : (
                    current.staffRef && (
                      <div>Staff reference · {current.staffRef}</div>
                    )
                  )}
                  <div className="dashActions">
                    {counter && (
                      <Link href={"/counter/" + current.id}>
                        <Plus size={18} />
                        New counter bill
                      </Link>
                    )}
                    {owner && go("menu", "Manage menu", QrCode)}
                    {!counter &&
                      queue &&
                      go("kitchen", "Kitchen queue", ChefHat)}
                    {current.role === "accountant" &&
                      go("finance", "Open finance", Wallet)}
                  </div>
                  <Shopfront />
                </div>
                <Overview
                  key={current.id}
                  shop={current.id}
                  owner={owner}
                  queue={queue}
                >
                  {(refresh) =>
                    counter && (
                      <Counter
                        onChange={refresh}
                        key={current.id}
                        shop={current.id}
                        name={current.name}
                        role={current.role}
                      />
                    )
                  }
                </Overview>
              </>
            )}
            {panel === "staff" && (
              <aside className="dashStaff">
                <section>
                  <h2>
                    <Users />
                    Join a shop
                  </h2>
                  <form onSubmit={(e) => submit(e, "join")}>
                    <label>
                      Invitation code
                      <input
                        name="code"
                        required
                        pattern="[a-f0-9]{32}"
                        autoComplete="off"
                      />
                    </label>
                    <button disabled={busy || dirty}>Join shop</button>
                  </form>
                  {current?.profile && (
                    <form
                      key={current.id}
                      onSubmit={(e) => submit(e, "invite")}
                    >
                      <h2>
                        <Users />
                        Invite staff · {current.name}
                      </h2>
                      <label>
                        Staff email
                        <input
                          name="email"
                          type="email"
                          maxLength={254}
                          required
                        />
                      </label>
                      <label>
                        Role
                        <select name="role">
                          {["cashier", "manager", "kitchen", "accountant"].map(
                            (r) => (
                              <option key={r}>{r}</option>
                            ),
                          )}
                        </select>
                      </label>
                      <button disabled={busy}>Create invite</button>
                      {code && (
                        <p>
                          Share privately with this email owner. Valid once for
                          24 hours. <code>{code}</code>
                        </p>
                      )}
                    </form>
                  )}
                  {current?.profile && (
                    <StaffList
                      key={current.id + "-" + inviteRevision}
                      shop={current}
                      clearCode={() => setCode("")}
                    />
                  )}
                </section>
              </aside>
            )}
            {panel === "settings" && (!current || owner) && (
              <div className="dashSettings">
                <div className="dashContext">
                  {current ? (
                    <p>
                      {current.name} · Payment verification:{" "}
                      {current.verification?.replaceAll("_", " ")}
                      {dirty ? " · Unsaved changes" : ""}
                    </p>
                  ) : (
                    <p>
                      Enter your business details below. Have an invitation?{" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => navigate("staff")}
                      >
                        Join a shop
                      </button>
                    </p>
                  )}
                </div>
                <form onSubmit={submit}>
                  <fieldset disabled={busy}>
                    <section>
                      <h2>
                        <Store />
                        Business profile
                      </h2>
                      <div className="pair">
                        <label>
                          Shop name
                          <input
                            required
                            maxLength={80}
                            value={form.name}
                            onChange={(e) => change({ name: e.target.value })}
                          />
                        </label>
                        {choice("Category", "category", categories)}
                        <label>
                          Address and city
                          <input
                            required
                            minLength={3}
                            maxLength={240}
                            value={form.address}
                            onChange={(e) =>
                              change({ address: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          PIN code
                          <input
                            required
                            inputMode="numeric"
                            pattern="[1-9][0-9]{5}"
                            maxLength={6}
                            value={form.pin}
                            onChange={(e) => change({ pin: e.target.value })}
                          />
                        </label>
                        <label>
                          Shop mobile (10 digits)
                          <input
                            required
                            type="tel"
                            pattern="[6-9][0-9]{9}"
                            maxLength={10}
                            value={form.phone}
                            onChange={(e) => change({ phone: e.target.value })}
                          />
                        </label>
                        {choice("Menu language", "language", [
                          "English",
                          "Tamil",
                          "Both",
                        ])}
                      </div>
                    </section>
                    <section>
                      <h2>
                        <Clock3 />
                        Weekly schedule
                      </h2>
                      <p>
                        India time · Closing before opening means the following
                        day.
                      </p>
                      <div className="week">
                        {weekdays.map((d, i) => (
                          <button
                            type="button"
                            key={d}
                            aria-pressed={form.days.includes(i)}
                            onClick={() =>
                              change({
                                days: form.days.includes(i)
                                  ? form.days.filter((x) => x !== i)
                                  : [...form.days, i],
                              })
                            }
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                      <div className="times">
                        {(["opens", "closes", "reset"] as const).map((k, i) => (
                          <label key={k}>
                            {["Opens", "Closes", "Daily reset"][i]}
                            <input
                              type="time"
                              required
                              value={form[k]}
                              onChange={(e) => change({ [k]: e.target.value })}
                            />
                          </label>
                        ))}
                      </div>
                      <label>
                        <input
                          type="checkbox"
                          checked={form.paused}
                          onChange={(e) => change({ paused: e.target.checked })}
                        />{" "}
                        Pause new orders
                      </label>
                    </section>
                    <section>
                      <h2>
                        <ReceiptText />
                        Billing preferences
                      </h2>
                      <div className="pair">
                        {choice("Operating mode", "mode", modes)}
                        {choice("GST registration", "tax", [
                          "Unregistered",
                          "Regular",
                          "Composition",
                        ])}
                        {form.tax !== "Unregistered" && (
                          <label>
                            GSTIN
                            <input
                              value={form.gstin}
                              required
                              maxLength={15}
                              pattern="[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]"
                              onChange={(e) =>
                                change({ gstin: e.target.value.toUpperCase() })
                              }
                            />
                          </label>
                        )}
                      </div>
                      <p>
                        Setup only. Saving does not activate payments or
                        validate tax registration.
                      </p>
                    </section>
                    <button
                      className="btn"
                      disabled={!form.days.length || form.opens === form.closes}
                    >
                      {busy
                        ? "Working…"
                        : current
                          ? "Save changes"
                          : "Create shop"}
                    </button>
                    {(!form.days.length || form.opens === form.closes) && (
                      <p>
                        Choose at least one day and different opening and
                        closing times.
                      </p>
                    )}
                  </fieldset>
                </form>
              </div>
            )}
            {message && (
              <div className="notice" role="status">
                {message}
                <button onClick={() => setMessage("")} aria-label="Dismiss">
                  ×
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
