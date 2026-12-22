"use client";

import { useEffect, useState } from "react";
import { Workspace } from "../workspace";
import { Printer, ReceiptText, Plus } from "lucide-react";
import "./billing.css";
import { scanMatch } from "./scanner";
import { Paper, money, stamp, tender, type Bill, type Summary } from "./paper";

type Product = {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  hsn: string | null;
  rate: number | null;
  weight_grams: number | null;
  price_paise: number;
  available: boolean;
  active: boolean;
  units: number | null;
  loose: number;
  revision: number;
  stock_rev: number;
};
type Register = {
  items: Product[];
  turns: {
    number: string;
    day: string;
    stage: string;
    revision: number;
    token: number;
  }[];
  day: string;
  docs: Summary[];
  closing: Record<string, number>;
  drawer: {
    expected: number;
    today: boolean;
    entries: {
      request: string;
      seq: number;
      kind: string;
      amount: number;
      expected: number;
      recorded: string;
    }[];
  };
  gross: number;
  credits: number;
  tax: number;
};
type Line = { id: string; qty: number };
async function call<T>(body: object): Promise<T> {
  const id = new URLSearchParams(location.search).get("shop") ?? "";
  const result = await fetch(
    "/merchant?action=billing&shop=" + encodeURIComponent(id),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    },
  );
  if (!result.ok)
    throw Error(
      result.status === 403 || result.status === 401
        ? "Sign in as the shop owner."
        : result.status === 409 &&
            "action" in body &&
            (body.action === "credit" || body.action === "credit_preview")
          ? "Return unavailable. Check previous credits and remaining quantities before retrying."
          : result.status === 409
            ? "Check stock, tax settings, duplicate codes and recent changes. Refresh before retrying."
            : result.status === 422
              ? "Check quantities, codes and rates."
              : "Unable to confirm. Check history before retrying.",
    );
  return result.json();
}
function Returns({
  bill,
  perform,
  posted,
}: {
  bill: Bill;
  perform: (fn: () => Promise<void>) => void;
  posted: (note: Bill) => Promise<void>;
}) {
  const [available, setAvailable] = useState<Bill>();
  const [review, setReview] = useState<{
    preview: Bill;
    lines: Line[];
    request: string;
    reason: string;
  }>();
  const original = bill.number;
  if (!available)
    return (
      <button
        className="creditStart"
        onClick={() =>
          perform(async () => {
            setAvailable(
              await call<Bill>({ action: "credit_preview", original }),
            );
          })
        }
      >
        Check return balance
      </button>
    );
  return (
    <form
      className="returnPanel"
      onSubmit={(e) => {
        e.preventDefault();
        if (review) {
          const { lines, request, reason, preview } = review;
          perform(async () =>
            posted(
              await call<Bill>({
                action: "credit",
                original,
                request,
                lines,
                reason,
                returned: true,
                confirm: preview.quote,
              }),
            ),
          );
          return;
        }
        const data = new FormData(e.currentTarget);
        const lines = available.lines
          .map((l) => ({ id: l.id, qty: Number(data.get(l.id)) }))
          .filter((l) => l.qty > 0);
        const reason = String(data.get("reason"));
        perform(async () => {
          if (!lines.length) throw Error("Enter a quantity to return.");
          const preview = await call<Bill>({
            action: "credit_preview",
            original,
            lines,
          });
          setReview({ preview, lines, reason, request: crypto.randomUUID() });
        });
      }}
    >
      <h3>Credit note · {original}</h3>
      <p>
        Already credited {money(available.prior_credit ?? 0)} · Remaining{" "}
        {money(available.total)}
      </p>
      <div hidden={!!review}>
        <p>Enter units or grams to return. Leave other quantities at zero.</p>
        {available.lines.map((l) => (
          <label key={l.id} className="billRow">
            {l.name} · up to {l.qty}{" "}
            {l.grams ? "g" : l.qty === 1 ? "unit" : "units"}
            <input
              required
              type="number"
              name={l.id}
              min={0}
              max={l.qty}
              step={1}
              defaultValue={0}
            />
          </label>
        ))}
        <label>
          Reason
          <select required name="reason">
            <option value="">Choose reason</option>
            <option value="return">Return</option>
            <option value="cancelled">Cancellation</option>
            <option value="error">Billing error</option>
          </select>
        </label>
        <button type="submit">Review credit</button>
      </div>
      {review && (
        <div>
          {review.preview.lines.map((l) => (
            <p key={l.id}>
              {l.name} · {l.qty}{" "}
              {l.grams ? "g" : l.qty === 1 ? "unit" : "units"} ·{" "}
              {money(l.total)}
            </p>
          ))}
          <b>
            Return {money(review.preview.total)} · Includes tax{" "}
            {money(review.preview.tax)}
          </b>
          <p>
            {review.preview.final_credit
              ? "Closes any open service token."
              : "The service token stays unchanged."}{" "}
            Adjust stock separately. This records a return without moving money.
          </p>
          <label>
            <input required type="checkbox" /> I already returned{" "}
            {money(review.preview.total)} by {tender[bill.payment]}.
          </label>
          <div className="actions">
            <button type="button" onClick={() => setReview(undefined)}>
              Edit return
            </button>
            <button className="primary" type="submit">
              Record credit
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
const movement: Record<string, string> = {
  float: "Opening float",
  in: "Cash in",
  out: "Cash out",
  deposit: "Bank deposit",
  count: "Physical count",
};
function DrawerPanel({
  data,
  busy,
  update,
}: {
  data: Register;
  busy: boolean;
  update: (body: object) => void;
}) {
  const { entries, expected, today } = data.drawer;
  const [kind, select] = useState(entries.length ? "count" : "float");
  const [value, enter] = useState("");
  const [whole, part = ""] = value.split(".");
  const paise = /^\d{1,9}(?:\.\d{1,2})?$/.test(value)
    ? Number(whole) * 100 + Number(part.padEnd(2, "0"))
    : -1;
  const count = kind === "count";
  const last = entries[0];
  const valid =
    paise >= (count ? 0 : 1) &&
    (!["out", "deposit"].includes(kind) || paise <= expected);
  const difference = (n: number) =>
    n === 0 ? "Balanced" : (n < 0 ? "Short " : "Over ") + money(Math.abs(n));
  return (
    <section className="drawerPanel">
      <h3>Cash drawer · All counters</h3>
      <div className="billRow">
        <span>Expected in drawer</span>
        <strong>{money(expected)}</strong>
      </div>
      <p>
        {last?.kind === "count" && last.expected === expected
          ? "Last count · " +
            money(last.amount) +
            " · " +
            difference(last.amount - expected)
          : "Count needed to reconcile this balance."}
      </p>
      {today && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (
              !valid ||
              busy ||
              !confirm(
                movement[kind] +
                  " · " +
                  money(paise) +
                  " for " +
                  data.day +
                  "? This entry stays in the drawer history.",
              )
            )
              return;
            update({
              action: "drawer",
              kind,
              day: data.day,
              request: crypto.randomUUID(),
              amount: paise,
              revision: entries.length,
              expected,
            });
          }}
        >
          <label>
            Drawer entry
            <select
              value={kind}
              onChange={(e) => {
                select(e.target.value);
                enter("");
              }}
            >
              {Object.entries(movement)
                .filter(([key]) => key !== "float" || !entries.length)
                .map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {count ? "Counted cash" : "Amount"} (₹)
            <input
              inputMode="decimal"
              value={value}
              placeholder="0.00"
              onChange={(e) => enter(e.target.value)}
            />
          </label>
          {valid && (
            <p aria-live="polite">
              {count
                ? difference(paise - expected)
                : "New balance " +
                  money(
                    expected +
                      (["out", "deposit"].includes(kind) ? -paise : paise),
                  )}
            </p>
          )}
          <button disabled={busy || !valid}>
            {count ? "Save count" : "Record movement"}
          </button>
        </form>
      )}
      {entries.map((row) => (
        <div key={row.request} className="billRow">
          <span>
            {stamp(row.recorded)} · {movement[row.kind]}
          </span>
          <b>
            {money(row.amount)}
            {row.kind === "count" &&
              " · " + difference(row.amount - row.expected)}
          </b>
        </div>
      ))}
    </section>
  );
}
export default function Billing() {
  const [data, set] = useState<Register>(),
    [busy, wait] = useState(false),
    [message, tell] = useState(""),
    [tab, show] = useState("New bill"),
    [query, search] = useState(""),
    [selected, choose] = useState(""),
    [cart, lines] = useState<Line[]>([]),
    [method, pay] = useState("cash"),
    [service, queue] = useState(false),
    [bill, display] = useState<Bill>(),
    [request, identify] = useState("");
  async function perform(fn: () => Promise<void>) {
    if (busy) return;
    wait(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      tell(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "Connection lost. Check saved bills before retrying.",
      );
    } finally {
      wait(false);
    }
  }
  async function load(day?: string) {
    set(await call<Register>({ action: "view", day }));
  }
  useEffect(() => {
    let active = true;
    call<Register>({ action: "view" })
      .then((r) => {
        if (active) set(r);
      })
      .catch(() => {
        if (active) tell("Sign in as the owner or refresh to retry.");
      });
    return () => {
      active = false;
    };
  }, []);
  function update(body: object) {
    void perform(async () => {
      await call(body);
      await load(data?.day);
      tell("Updated.");
    });
  }
  const items = data?.items ?? [],
    selectedItem = items.find((x) => x.id === selected) ?? items[0];
  const found = items.filter(
    (x) =>
      x.available &&
      x.active &&
      [x.name, x.barcode, x.sku].some((v) =>
        v?.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  function add(p: Product) {
    lines(
      cart.some((l) => l.id === p.id)
        ? cart.map((l) =>
            l.id === p.id ? { ...l, qty: l.qty + (p.weight_grams || 1) } : l,
          )
        : [...cart, { id: p.id, qty: p.weight_grams || 1 }],
    );
    search("");
  }
  function sale(confirm?: string) {
    const id = confirm ? request : crypto.randomUUID();
    identify(id);
    void perform(async () => {
      const b = await call<Bill>({
        action: "sale",
        request: id,
        payment: method,
        service,
        lines: cart,
        confirm,
      });
      display(b);
      if (b.number) {
        lines([]);
        queue(false);
        pay("cash");
        await load();
      }
      window.scrollTo(0, 0);
    });
  }
  return (
    <Workspace page="billing">
      <main className="wrap billing">
        <div className="billRow">
          <h1>Billing &amp; services</h1>
          <button
            disabled={busy}
            onClick={() => perform(() => load(data?.day))}
          >
            Refresh
          </button>
        </div>
        <nav>
          {["New bill", "Stock & codes", "Service queue", "Daily closing"].map(
            (t) => (
              <button
                key={t}
                disabled={busy}
                aria-pressed={tab === t}
                onClick={() => {
                  show(t);
                  display(undefined);
                  tell("");
                }}
              >
                {t}
              </button>
            ),
          )}
        </nav>
        {message && <p role="alert">{message}</p>}
        {!data && !message && <p>Opening register…</p>}
        {data && (
          <fieldset disabled={busy}>
            {bill ? (
              <>
                <Paper bill={bill} />
                <div className="actions">
                  <button onClick={() => display(undefined)}>
                    {bill.quote ? "Edit bill" : "Back to register"}
                  </button>
                  {bill.quote ? (
                    <button
                      className="primary"
                      onClick={() => sale(bill.quote)}
                    >
                      I received {money(bill.total)} · Record{" "}
                      {tender[bill.payment]}
                    </button>
                  ) : (
                    <button className="primary" onClick={() => window.print()}>
                      <Printer size={17} /> Print / Save PDF
                    </button>
                  )}
                </div>
                {!bill.quote && !bill.original && (
                  <Returns
                    key={bill.number}
                    bill={bill}
                    perform={perform}
                    posted={async (note) => {
                      display(note);
                      await load(data.day);
                    }}
                  />
                )}
              </>
            ) : tab === "New bill" ? (
              <div className="split">
                <section>
                  <h2>Find a product or service</h2>
                  <input
                    aria-label="Search catalogue"
                    placeholder="Name, SKU or scanned barcode"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && query) {
                        e.preventDefault();
                        const match = scanMatch(items, query);
                        if (match) add(match);
                        else tell("Choose a matching product below.");
                      }
                    }}
                  />
                  {!found.length && (
                    <p>No available matches. Check the shop catalogue.</p>
                  )}
                  {found.map((p) => (
                    <button key={p.id} className="pick" onClick={() => add(p)}>
                      <span>
                        {p.name}
                        <small>
                          {p.sku} {money(p.price_paise)} /{" "}
                          {p.weight_grams ? p.weight_grams + " g" : "unit"}
                        </small>
                      </span>
                      <Plus size={18} />
                    </button>
                  ))}
                </section>
                <section>
                  <h2>
                    <ReceiptText size={20} /> Walk-in sale
                  </h2>
                  <small>
                    Local supplies under ₹50,000 · Prices include tax
                  </small>
                  {!cart.length && <p>Select an item to start.</p>}
                  {cart.map((l) => {
                    const p = items.find((p) => p.id === l.id);
                    return (
                      <div className="billRow" key={l.id}>
                        <label>
                          {p?.name} · {p?.weight_grams ? "Grams" : "Units"}
                          <input
                            type="number"
                            min="1"
                            step="1"
                            value={l.qty || ""}
                            onChange={(e) =>
                              lines(
                                cart.map((x) =>
                                  x.id === l.id
                                    ? { ...x, qty: Number(e.target.value) }
                                    : x,
                                ),
                              )
                            }
                          />
                        </label>
                        <button
                          onClick={() =>
                            lines(cart.filter((x) => x.id !== l.id))
                          }
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                  <label>
                    Payment received via
                    <select
                      value={method}
                      onChange={(e) => pay(e.target.value)}
                    >
                      {["cash", "external_upi", "external_card"].map((k) => (
                        <option key={k} value={k}>
                          {tender[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={service}
                      onChange={(e) => queue(e.target.checked)}
                    />{" "}
                    Add a service token
                  </label>
                  <p>
                    Record only payments collected outside BillKart. Review tax
                    and total before accepting payment.
                  </p>
                  <button
                    className="primary"
                    disabled={
                      !cart.length ||
                      cart.some((l) => !Number.isInteger(l.qty) || l.qty < 1)
                    }
                    onClick={() => sale()}
                  >
                    Review bill
                  </button>
                </section>
              </div>
            ) : tab === "Stock & codes" ? (
              <>
                <label>
                  Catalogue item
                  <select
                    value={selectedItem?.id ?? ""}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {items.map((x) => (
                      <option value={x.id} key={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedItem && (
                  <div
                    className="split"
                    key={
                      selectedItem.id +
                      "-" +
                      selectedItem.revision +
                      "-" +
                      selectedItem.stock_rev
                    }
                  >
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const v = new FormData(e.currentTarget);
                        update({
                          action: "setup",
                          id: selectedItem.id,
                          revision: selectedItem.revision,
                          sku: v.get("sku"),
                          barcode: v.get("barcode"),
                          hsn: v.get("hsn"),
                          rate:
                            v.get("rate") === ""
                              ? null
                              : Math.round(Number(v.get("rate")) * 100),
                        });
                      }}
                    >
                      <h2>Product details</h2>
                      <label>
                        SKU
                        <input
                          name="sku"
                          maxLength={32}
                          defaultValue={selectedItem.sku ?? ""}
                        />
                      </label>
                      <label>
                        Barcode digits
                        <input
                          name="barcode"
                          inputMode="numeric"
                          maxLength={32}
                          defaultValue={selectedItem.barcode ?? ""}
                        />
                      </label>
                      <label>
                        HSN / SAC
                        <input
                          name="hsn"
                          inputMode="numeric"
                          defaultValue={selectedItem.hsn ?? ""}
                        />
                      </label>
                      <label>
                        GST rate (%)
                        <input
                          name="rate"
                          type="number"
                          min="0"
                          max="100"
                          step=".01"
                          defaultValue={
                            selectedItem.rate === null
                              ? ""
                              : selectedItem.rate / 100
                          }
                        />
                      </label>
                      <button className="primary">Save details</button>
                    </form>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const v = new FormData(e.currentTarget);
                        update({
                          action: "adjust",
                          id: selectedItem.id,
                          revision: selectedItem.stock_rev,
                          delta: Number(v.get("delta")),
                          reason: v.get("reason"),
                        });
                      }}
                    >
                      <h2>Adjust stock</h2>
                      <p>
                        {selectedItem.units === null
                          ? "Tracking off · Add stock to begin"
                          : selectedItem.units + " whole units"}
                        {selectedItem.weight_grams
                          ? " · " + selectedItem.loose + " loose grams"
                          : ""}
                      </p>
                      <label>
                        Change in whole units
                        <input
                          name="delta"
                          type="number"
                          placeholder="+10 or -2"
                          required
                        />
                      </label>
                      <label>
                        Reason
                        <select name="reason" required>
                          <option value="">Choose reason</option>
                          {["delivery", "damage", "return", "count"].map(
                            (r) => (
                              <option key={r}>{r}</option>
                            ),
                          )}
                        </select>
                      </label>
                      <button>Apply adjustment</button>
                    </form>
                  </div>
                )}
              </>
            ) : tab === "Service queue" ? (
              <section>
                <h2>Service queue · {data.turns.length} open</h2>
                {!data.turns.length && (
                  <p>Add a service token when recording a bill.</p>
                )}
                {data.turns.map((t) => (
                  <div key={t.number} className="billRow">
                    <div>
                      <b>
                        #{t.token} · {t.stage}
                      </b>
                      <small>
                        {t.number} · {t.day}
                      </small>
                    </div>
                    <div className="actions">
                      {(t.stage === "waiting"
                        ? ["serving", "skipped"]
                        : t.stage === "serving"
                          ? ["done", "skipped"]
                          : ["waiting"]
                      ).map((stage) => (
                        <button
                          key={stage}
                          disabled={
                            stage === "serving" &&
                            data.turns.some((x) => x.stage === "serving")
                          }
                          onClick={() =>
                            update({
                              action: "turn",
                              stage,
                              number: t.number,
                              revision: t.revision,
                            })
                          }
                        >
                          {
                            (
                              {
                                serving: "Call",
                                skipped: "Skip",
                                done: "Finish",
                                waiting: "Recall",
                              } as Record<string, string>
                            )[stage]
                          }
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            ) : (
              <section className="closing">
                <div className="billRow">
                  <h2>Daily closing · IST</h2>
                  <input
                    type="date"
                    aria-label="Closing date"
                    value={data.day}
                    onChange={(e) => {
                      const day = e.target.value;
                      if (day) void perform(() => load(day));
                    }}
                  />
                  <button onClick={() => window.print()}>
                    Print / Save PDF
                  </button>
                </div>
                <h3>Net collections · All counters before fees</h3>
                {Object.keys(tender).map((k) => (
                  <div key={k} className="billRow">
                    <span>{tender[k]}</span>
                    <b>{money(data.closing[k] ?? 0)}</b>
                  </div>
                ))}
                <DrawerPanel
                  key={
                    data.day +
                    ":" +
                    data.drawer.entries.length +
                    ":" +
                    data.drawer.expected
                  }
                  data={data}
                  busy={busy}
                  update={update}
                />
                <h3>Billing register</h3>
                <p>
                  Gross {money(data.gross)} · Credits {money(data.credits)} ·
                  Net {money(data.gross - data.credits)} · Included GST after
                  credits {money(data.tax)}
                </p>
                {data.docs.map((d) => (
                  <div className="billRow" key={d.number}>
                    <button
                      onClick={() =>
                        perform(async () =>
                          display(
                            await call<Bill>({
                              action: "view",
                              number: d.number,
                            }),
                          ),
                        )
                      }
                    >
                      {d.number}
                    </button>
                    <span>{tender[d.payment]}</span>
                    <b>
                      {d.original ? "−" : ""}
                      {money(d.total)}
                    </b>
                  </div>
                ))}
              </section>
            )}
          </fieldset>
        )}
      </main>
    </Workspace>
  );
}
