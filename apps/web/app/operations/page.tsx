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
  suspended: "Suspended",
  active: "Active subscriptions",
  support: "Support open",
  investigations: "Finance reviews",
};
const time = (value: string) =>
  new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) +
  " IST";
async function load(
  action: string,
  search: string,
  offset: number,
  shop?: Shop,
  signal?: AbortSignal,
): Promise<Report> {
  const r = await fetch("/merchant?action=operations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action,
      search,
      offset,
      shop: shop?.id,
      revision: shop?.revision,
      readiness_confirmed: action === "pilot_activate",
    }),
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
export default function Operations() {
  const [data, set] = useState<Report>(),
    [busy, wait] = useState(true),
    [error, warn] = useState(""),
    [search, query] = useState(""),
    [offset, page] = useState(0),
    [updated, stamp] = useState("");
  async function run(
    action = "list",
    shop?: Shop,
    next = offset,
    term = search,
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
      const result = await load(action, term, next, shop);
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
                    );
                  }}
                >
                  <label>
                    Shop name or ID
                    <input name="term" maxLength={80} defaultValue={search} />
                  </label>
                  <button>Search</button>
                </form>
                <small>
                  Unreviewed shops can trade. Suspension blocks new sales and
                  stops pending promotions. Existing orders and refunds remain
                  available.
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
                        {x.until_at ? " · Period ends " + time(x.until_at) : ""}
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
