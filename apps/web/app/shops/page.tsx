"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Store, Clock3, ReceiptText, Users } from "lucide-react";
import { Brand } from "../brand";
import "./shops.css";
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

export default function Shops() {
  const [list, setList] = useState<Entry[]>();
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [inviteRevision, bumpInvites] = useState(0);
  const [dirty, setDirty] = useState(false);
  const current = list?.find((item) => item.id === form.id);
  function select(item?: Entry) {
    setForm(item?.profile ?? { ...initial, id: crypto.randomUUID() });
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
          select(entries.find((x) => x.profile));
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
        select(entries.find((item) => item.id === form.id));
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
  return (
    <div className="merchant">
      <header className="wrap">
        <Brand />
        <Link href="/account">
          <ArrowLeft size={16} /> Account
        </Link>
      </header>
      <main className="wrap">
        <small>Merchant workspace</small>
        <h1>Shop settings</h1>
        {!list ? (
          <p role="status">{message || "Loading your shops…"}</p>
        ) : (
          <div className="workspace">
            <aside>
              <section>
                <h2>
                  <Store />
                  Your shops
                </h2>
                {list.map((item) =>
                  item.profile ? (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={current === item}
                      disabled={busy}
                      onClick={() => {
                        if (!dirty || confirm("Discard unsaved changes?"))
                          select(item);
                      }}
                    >
                      {item.name}
                    </button>
                  ) : (
                    <p key={item.id}>
                      {item.name} · {item.role}
                      {item.staffRef && (
                        <>
                          <br />
                          Staff reference <code>{item.staffRef}</code>
                        </>
                      )}
                    </p>
                  ),
                )}
                <button
                  disabled={busy}
                  aria-pressed={!current}
                  onClick={() => {
                    if (!dirty || confirm("Discard unsaved changes?")) select();
                  }}
                >
                  + New shop
                </button>
                {current && (
                  <>
                    <p>
                      {dirty
                        ? "Unsaved changes"
                        : current.open
                          ? "Open by schedule"
                          : "Closed by schedule"}
                    </p>
                    <p>
                      Payment verification ·{" "}
                      {current.verification?.replaceAll("_", " ")}
                    </p>
                    <Link
                      className="btn small"
                      onClick={(event) => {
                        if (dirty && !confirm("Discard unsaved changes?"))
                          event.preventDefault();
                      }}
                      href={"/menu?shop=" + current.id}
                    >
                      Manage menu
                    </Link>
                  </>
                )}
              </section>
              <section>
                <h2>
                  <Users />
                  Staff access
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
                {current && (
                  <form key={current.id} onSubmit={(e) => submit(e, "invite")}>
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
                        Share privately with this email owner. Valid once for 24
                        hours. <code>{code}</code>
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
              {current && (
                <section>
                  <Link
                    className="btn small"
                    href={"/kitchen?shop=" + current.id}
                  >
                    Kitchen queue
                  </Link>{" "}
                  <Link
                    className="btn small"
                    href={"/billing?shop=" + current.id}
                  >
                    Billing &amp; services
                  </Link>{" "}
                  <Link
                    className="btn small"
                    href={"/customers?shop=" + current.id}
                  >
                    Customers
                  </Link>{" "}
                  <Link
                    className="btn small"
                    href={"/subscription?shop=" + current.id}
                  >
                    Subscription
                  </Link>{" "}
                  <Link
                    className="btn small"
                    href={"/campaigns?shop=" + current.id}
                  >
                    WhatsApp campaigns
                  </Link>
                </section>
              )}
              {list
                .filter((x) =>
                  ["manager", "cashier", "kitchen"].includes(x.role),
                )
                .map((x) => (
                  <section key={"queue" + x.id}>
                    <Link href={"/kitchen?shop=" + x.id}>
                      Kitchen queue · {x.name}
                    </Link>
                  </section>
                ))}
              {list
                .filter((x) => x.role === "accountant" || x.id === current?.id)
                .map((x) => (
                  <section key={"finance" + x.id}>
                    <Link className="btn small" href={"/finance?shop=" + x.id}>
                      Finance · {x.name}
                    </Link>
                  </section>
                ))}
              {current && (
                <Counter
                  key={current.id}
                  shop={current.id}
                  name={current.name}
                />
              )}
              {list
                .filter((x) => ["cashier", "manager"].includes(x.role))
                .map((x) => (
                  <Counter key={x.id} shop={x.id} name={x.name} role={x.role} />
                ))}
            </aside>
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
                        onChange={(e) => change({ address: e.target.value })}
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
                    India time · Closing before opening means the following day.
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
                    Setup only. Saving does not activate payments or validate
                    tax registration.
                  </p>
                </section>
                <button
                  className="btn"
                  disabled={!form.days.length || form.opens === form.closes}
                >
                  {busy ? "Working…" : current ? "Save changes" : "Create shop"}
                </button>
                {(!form.days.length || form.opens === form.closes) && (
                  <p>
                    Choose at least one day and different opening and closing
                    times.
                  </p>
                )}
              </fieldset>
            </form>
            {message && (
              <div className="notice" role="status">
                {message}
                <button onClick={() => setMessage("")} aria-label="Dismiss">
                  ×
                </button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
