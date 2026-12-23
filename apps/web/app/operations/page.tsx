"use client";
import { useState, useEffect } from "react";
import { Workspace } from "../workspace";
import "../customers/customers.css";

type Shop = {
  id: string;
  name: string;
  state: string;
  revision: number;
  members: number;
  pilot: null | {
    active: boolean;
    started: string;
    orders: number;
    paid: number;
    gateway: number;
    gross: number;
    refunded: number;
  };
  support: boolean;
  finance: boolean;
  access: string;
  plan: string | null;
  phase: string | null;
  delayed: boolean | null;
  cancelling: boolean | null;
  grace_until: string | null;
  until_at: string | null;
  book_flags: number;
  gateway_flags: number;
  payout_flags: number;
  refund_flags: number;
  requests: number;
  activity: { actor: string; recorded: string; action: string }[] | null;
};
type Report = {
  summary: Record<string, number>;
  rows: Shop[];
  more: boolean;
  can_export: boolean;
  pilot_mode: "local" | "closed" | "pilot";
  pilot_count: number;
  capacity: number | null;
  registration_open: boolean;
};
const labels: Record<string, string> = {
  shops: "All shops",
  approved: "Approved",
  unreviewed: "Awaiting review",
  trials: "Current trials",
  grace: "In grace period",
  subscriptions: "Subscriptions needing review",
  suspended: "Suspended",
  active: "Active subscriptions",
  support: "Support open",
  investigations: "Finance reviews",
};
const time = (value: string) =>
  new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) +
  " IST";
async function post<T>(body: object, signal?: AbortSignal): Promise<T> {
  const r = await fetch("/merchant?action=operations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (!r.ok)
    throw Error(
      [401, 403].includes(r.status)
        ? "Sign in as an administrator with MFA and check permissions."
        : r.status === 409
          ? "Refresh and check approval, owner, finance review and pilot capacity."
          : r.status === 429
            ? "Too many requests. Try again shortly."
            : "Dashboard unavailable. Refresh before retrying.",
    );
  return r.json();
}
function load(
  action: string,
  search: string,
  offset: number,
  shop?: Shop,
  signal?: AbortSignal,
  queue = "all",
) {
  return post<Report>(
    {
      action,
      search,
      offset,
      shop: shop?.id,
      revision: shop?.revision,
      readiness_confirmed: action === "pilot_activate",
      queue,
    },
    signal,
  );
}
type HistoryPage = {
  entries: { kind: string; actor: string; recorded: string }[];
  more: boolean;
};
const events: Record<string, string> = {
  "crm.list": "Viewed customer dashboard",
  "crm.export": "Exported customer counts",
  "crm.review": "Reviewed privacy request",
  "crm.resolve": "Resolved privacy request",
  "operations.open": "Opened support case",
  "operations.close": "Closed support case",
  "operations.approve": "Approved or reinstated shop",
  "operations.suspend": "Suspended shop",
  "operations.investigate": "Started finance review",
  "operations.clear": "Closed finance review",
  "operations.pilot_activate": "Activated pilot",
  "operations.pilot_pause": "Paused pilot",
};
function Audit({ id }: { id: string }) {
  const [data, set] = useState<HistoryPage>(),
    [offset, page] = useState(0),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  async function read(start: number) {
    wait(true);
    warn("");
    try {
      set(
        await post<HistoryPage>({ action: "audit", shop: id, offset: start }),
      );
      page(start);
    } catch (e) {
      set(undefined);
      warn(e instanceof Error ? e.message : "History unavailable.");
    } finally {
      wait(false);
    }
  }
  return (
    <section>
      <button
        disabled={busy}
        aria-expanded={!!data}
        onClick={() => (data ? set(undefined) : void read(0))}
      >
        {busy
          ? "Loading…"
          : data
            ? "Hide audit history"
            : "View CRM and shop review history"}
      </button>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {!data.entries.length && <p>No activity recorded.</p>}
          {data.entries.map((e, i) => (
            <p key={i}>
              {events[e.kind] ?? e.kind} · {time(e.recorded)}
              <br />
              <small style={{ overflowWrap: "anywhere" }}>
                Actor {e.actor}
              </small>
            </p>
          ))}
          <div className="crActions">
            <button
              disabled={!offset || busy}
              onClick={() => read(offset - 20)}
            >
              Newer events
            </button>
            <button
              disabled={!data.more || busy}
              onClick={() => read(offset + 20)}
            >
              Older events
            </button>
          </div>
        </>
      )}
    </section>
  );
}
type PilotReport = {
  day: string;
  observed: string;
  more: boolean;
  rows: (Pick<Shop, "id" | "name" | "support" | "finance"> & {
    active: boolean;
    paid: number;
    gross: number;
    refunded: number;
    unresolved: number;
    waiting: number;
    oldest: string | null;
  })[];
};

function PilotMonitor() {
  const [report, setReport] = useState<PilotReport>(),
    [days, setDays] = useState(0),
    [offset, setOffset] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function read(start: number) {
    setBusy(true);
    setError("");
    try {
      setReport(
        await post<PilotReport>({
          action: "pilot_monitor",
          days_back: days,
          offset: start,
        }),
      );
      setOffset(start);
    } catch (e) {
      setReport(undefined);
      setError(e instanceof Error ? e.message : "Pilot report unavailable.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="pilot-title">
      <h2 id="pilot-title">Pilot monitoring</h2>
      <p>
        Review enrolled and paused shops. Refunds follow the original payment
        day. Kitchen and support status are current at refresh.
      </p>
      <fieldset disabled={busy}>
        <div className="crActions">
          <label>
            Payment day (IST)
            <select
              value={days}
              onChange={(e) => {
                setDays(Number(e.target.value));
                setReport(undefined);
                setError("");
              }}
            >
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i} value={i}>
                  {i === 0 ? "Today" : i === 1 ? "Yesterday" : i + " days ago"}
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => read(0)}>
            {busy
              ? "Checking…"
              : report
                ? "Refresh pilot report"
                : "View pilot report"}
          </button>
          {report && (
            <button onClick={() => setReport(undefined)}>Hide report</button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {report && (
          <>
            <p role="status">
              Payments on {report.day} · Checked {time(report.observed)}
            </p>
            {!report.rows.length && <p>No pilot shops on this page.</p>}
            {report.rows.map((row) => (
              <article className="crRow" key={row.id}>
                <div>
                  <small>
                    {row.active ? "Enrolled" : "Paused"}
                    {row.support ? " · Support case open" : ""}
                    {row.finance ? " · Finance review" : ""}
                  </small>
                  <h3>{row.name}</h3>
                  <small>{row.id}</small>
                  <p>
                    {row.paid} paid · Gross ₹{(row.gross / 100).toFixed(2)} ·
                    Refunded ₹{(row.refunded / 100).toFixed(2)} ·{" "}
                    {row.unresolved} refunds pending or under review
                  </p>
                  <p>
                    Kitchen · {row.waiting} awaiting collection
                    {row.oldest && " · Oldest payment " + time(row.oldest)}
                  </p>
                </div>
              </article>
            ))}
            {(offset > 0 || report.more) && (
              <div className="crActions">
                <button disabled={!offset} onClick={() => read(offset - 20)}>
                  Previous pilot shops
                </button>
                <button
                  disabled={!report.more}
                  onClick={() => read(offset + 20)}
                >
                  Next pilot shops
                </button>
              </div>
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}

export default function Operations() {
  const [data, set] = useState<Report>(),
    [busy, wait] = useState(true),
    [error, warn] = useState(""),
    [queue, filter] = useState("all"),
    [search, query] = useState(""),
    [offset, page] = useState(0),
    [updated, stamp] = useState("");
  async function run(
    action = "list",
    shop?: Shop,
    next = offset,
    term = search,
    selected = queue,
  ) {
    if (
      shop &&
      !confirm(
        (action === "pilot_activate"
          ? "I confirm the merchant agreement, KYC, physical QR check and staff training are complete. Activate pilot sales for "
          : action === "pilot_pause"
            ? "Stop new orders and bills while keeping existing orders available for "
            : action === "suspend"
              ? "Suspend new sales and stop all pending promotions for "
              : action === "approve"
                ? "Approve shop review for "
                : action + " review for ") +
          shop.name +
          " (" +
          shop.id +
          ")?",
      )
    )
      return;
    wait(true);
    warn("");
    try {
      const result = await load(action, term, next, shop, undefined, selected);
      if (action === "export") {
        const file = new Blob(
          [
            Object.keys(labels).join(",") +
              "\r\n" +
              Object.keys(labels)
                .map((k) => result.summary[k])
                .join(",") +
              "\r\n",
          ],
          { type: "text/csv" },
        );
        const a = document.createElement("a");
        a.href = URL.createObjectURL(file);
        a.download = "billkart-platform-counts.csv";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      } else {
        set(result);
        page(next);
        query(term);
        filter(selected);
        stamp(time(new Date().toISOString()));
      }
    } catch (e) {
      {
        set(undefined);
        warn(e instanceof Error ? e.message : "Refresh to retry.");
      }
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const c = new AbortController();
    load("list", "", 0, undefined, c.signal)
      .then((result) => {
        if (!c.signal.aborted) {
          set(result);
          stamp(time(new Date().toISOString()));
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(e.message);
      })
      .finally(() => {
        if (!c.signal.aborted) wait(false);
      });
    return () => c.abort();
  }, []);
  return (
    <Workspace page="operations">
      <main className="wrap crm">
        <small>Super Admin</small>
        <h1>Platform overview</h1>
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={busy}>
          <div className="crActions">
            <button onClick={() => run()}>
              {busy ? "Checking…" : "Refresh"}
            </button>
            {data?.can_export && (
              <button onClick={() => run("export")}>
                Download platform counts
              </button>
            )}
          </div>
          {data && (
            <>
              <small className="systemCheck">
                API, PostgreSQL and Redis responded · {updated}
              </small>
              <p>
                {data.pilot_mode === "pilot"
                  ? `Merchant pilot · ${data.pilot_count} of ${data.capacity} shops active. Registration: ${data.registration_open ? "public" : "invitation only"}. Only active, approved shops can take new sales.`
                  : data.pilot_mode === "local"
                    ? "Local development · Pilot restrictions are off."
                    : "Intake closed · New orders and bills are paused."}
              </p>
              <div className="crStats">
                {Object.entries(labels).map(([key, label]) => (
                  <section key={key}>
                    <small>{label}</small>
                    <strong>{data.summary[key]}</strong>
                  </section>
                ))}
              </div>
              <p>
                Counts and CSV cover the whole platform. A subscription in grace
                may also need review.
              </p>
              <PilotMonitor key={updated} />
              <section>
                <h2>Merchant directory</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      "list",
                      undefined,
                      0,
                      String(
                        new FormData(e.currentTarget).get("term") ?? "",
                      ).trim(),
                      String(
                        new FormData(e.currentTarget).get("queue") ?? "all",
                      ),
                    );
                  }}
                >
                  <label>
                    Shop name or ID
                    <input name="term" maxLength={80} defaultValue={search} />
                  </label>
                  <label>
                    Show shops
                    <select name="queue" defaultValue={queue}>
                      <option value="all">All shops</option>
                      <option value="unreviewed">Awaiting review</option>
                      <option value="approved">Approved</option>
                      <option value="suspended">Suspended</option>
                      <option value="support">Open support cases</option>
                      <option value="finance">Open finance reviews</option>
                      <option value="subscriptions">
                        Subscriptions needing review
                      </option>
                    </select>
                  </label>
                  <button>Search</button>
                </form>
                <small>
                  Suspension blocks new sales and stops pending promotions.
                  Existing orders and refunds remain available.
                </small>
                {!data.rows.length && <p>No matching merchants.</p>}
                {data.rows.map((x) => (
                  <article className="crRow" key={x.id}>
                    <div>
                      <small>
                        {x.state.toUpperCase()} · {x.members} members ·{" "}
                        {x.requests} campaign requests
                      </small>
                      <h2>{x.name}</h2>
                      <small>{x.id}</small>
                      <p>
                        {x.plan ?? "Starter"} · {x.access}
                        {x.phase && x.phase !== x.access ? " · " + x.phase : ""}
                        {x.grace_until
                          ? " · Grace ends " + time(x.grace_until)
                          : x.until_at
                            ? " · Period ends " + time(x.until_at)
                            : ""}
                        {x.delayed && " · Verification delayed"}
                        {x.cancelling && " · Cancellation pending"}
                      </p>
                      <p>
                        Flags · Gateway {x.gateway_flags} · Books {x.book_flags}{" "}
                        · Payout {x.payout_flags} · Refund {x.refund_flags}
                      </p>
                      {x.pilot && (
                        <section>
                          <h3>
                            Pilot · {x.pilot.active ? "Enrolled" : "Paused"}
                          </h3>
                          <small>
                            Orders created since {time(x.pilot.started)}
                          </small>
                          <p>
                            {x.pilot.orders} orders · {x.pilot.paid} paid ·{" "}
                            {x.pilot.gateway} gateway captures
                          </p>
                          <p>
                            Gross ₹{(x.pilot.gross / 100).toFixed(2)} ·
                            Processed refunds ₹
                            {(x.pilot.refunded / 100).toFixed(2)}
                          </p>
                        </section>
                      )}
                      <details>
                        <summary>Recent CRM access</summary>
                        {x.activity?.map((e, i) => (
                          <p key={i}>
                            {e.action} · {time(e.recorded)}
                            <small>Actor {e.actor}</small>
                          </p>
                        )) ?? <p>No recorded access.</p>}
                      </details>
                      <Audit key={updated + x.revision} id={x.id} />
                      <div className="crActions">
                        <button
                          onClick={() => run(x.support ? "close" : "open", x)}
                        >
                          {x.support
                            ? "Close support case"
                            : "Open support case"}
                        </button>
                        <button
                          onClick={() =>
                            run(x.finance ? "clear" : "investigate", x)
                          }
                        >
                          {x.finance
                            ? "Close finance review"
                            : "Start finance review"}
                        </button>
                        {data.pilot_mode === "pilot" &&
                          x.state === "approved" &&
                          (x.pilot?.active ? (
                            <button
                              className="danger"
                              onClick={() => run("pilot_pause", x)}
                            >
                              Pause pilot sales
                            </button>
                          ) : (
                            <button
                              disabled={
                                data.pilot_count >= (data.capacity ?? 0) ||
                                x.finance
                              }
                              onClick={() => run("pilot_activate", x)}
                            >
                              Activate pilot
                            </button>
                          ))}
                        {x.state !== "approved" && (
                          <button onClick={() => run("approve", x)}>
                            {x.state === "suspended" ? "Reinstate" : "Approve"}
                          </button>
                        )}
                        {x.state !== "suspended" && (
                          <button
                            className="danger"
                            onClick={() => run("suspend", x)}
                          >
                            Suspend
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
                <div className="crActions">
                  <button
                    disabled={!offset}
                    onClick={() => run("list", undefined, offset - 20)}
                  >
                    Previous
                  </button>
                  Page {offset / 20 + 1}
                  <button
                    disabled={!data.more}
                    onClick={() => run("list", undefined, offset + 20)}
                  >
                    Next
                  </button>
                </div>
              </section>
            </>
          )}
        </fieldset>
      </main>
    </Workspace>
  );
}
