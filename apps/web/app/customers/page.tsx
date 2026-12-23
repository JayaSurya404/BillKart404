"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Workspace } from "../workspace";
import "./customers.css";

type Counts = {
  profiles: number;
  repeat: number;
  recent: number;
  visits: number;
};
type CRM = Counts & {
  matching: number;
  caseCount: number;
  canProfiles: boolean;
  canExport: boolean;
  shop: string;
  rows: {
    id: string;
    visits: number;
    latest: string | null;
    suffix: string | null;
    offers: boolean;
  }[];
  cases: {
    id: string;
    stamp: string;
    profile: string | null;
    reviewed: string | null;
    resolved: string | null;
  }[];
};
const date = (s: string) =>
  new Date(s).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
async function call(
  action: string,
  offset: number,
  id?: string,
  segment = "all",
  caseOffset = 0,
) {
  const shop = new URLSearchParams(location.search).get("shop") ?? "";
  const response = await fetch(
    "/merchant?action=crm&shop=" + encodeURIComponent(shop),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        offset,
        case: id,
        segment,
        case_offset: caseOffset,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    },
  );
  if (!response.ok) throw Error();
  return response.json();
}
export default function Customers() {
  const [query, search] = useState("");
  const [data, set] = useState<CRM>(),
    [caseOffset, casePage] = useState(0),
    [segment, filter] = useState("all"),
    [offset, page] = useState(0),
    [busy, wait] = useState(true),
    [error, fail] = useState(false);
  function matches(p: CRM["rows"][number]) {
    const q = query.trim().toLowerCase();
    return (
      p.id.slice(0, 8).toLowerCase().includes(q) || !!p.suffix?.includes(q)
    );
  }
  async function load(
    action = "list",
    start = offset,
    id?: string,
    group = segment,
    cases = caseOffset,
  ) {
    search("");
    wait(true);
    fail(false);
    try {
      const result = await call(action, start, id, group, cases);
      if (action === "export") {
        const { profiles, repeat, recent, visits } = result as Counts;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(
          new Blob(
            [
              "Profiles,Repeat,Recent,Visits\r\n" +
                [profiles, repeat, recent, visits].join(",") +
                "\r\n",
            ],
            { type: "text/csv" },
          ),
        );
        link.download = "shop-visit-counts.csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } else {
        set(result);
        page(start);
        casePage(cases);
        filter(group);
      }
    } catch {
      set(undefined);
      fail(true);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    let active = true;
    call("list", 0)
      .then((x) => {
        if (active) set(x);
      })
      .catch(() => {
        if (active) fail(true);
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <Workspace page="customers">
      <main className="wrap crm">
        <small>{data?.shop} · Owner access</small>
        <h1>Customers</h1>
        <p>
          Visits customers chose to save in the last 90 days. Profiles are
          specific to this shop.
        </p>
        <fieldset disabled={busy}>
          <div className="crActions">
            <button onClick={() => load("list", 0, undefined, "all", 0)}>
              Refresh
            </button>
            {data?.canExport && (
              <button onClick={() => load("export")}>
                Export counts · CSV
              </button>
            )}
          </div>
          {error && (
            <p role="alert">Check shop ownership and sign-in, then refresh.</p>
          )}
          {data && (
            <>
              <div className="crStats">
                {[
                  ["Profiles", data.profiles],
                  ["Saved visits", data.visits],
                  ["2+ visits", data.repeat],
                  ["Visited in 30 days", data.recent],
                ].map(([name, n]) => (
                  <section key={name}>
                    <small>{name}</small>
                    <strong>{n}</strong>
                  </section>
                ))}
              </div>
              {data.canProfiles ? (
                <section>
                  <h2>Saved profiles</h2>
                  <div className="crActions">
                    <label>
                      Visit segment
                      <select
                        value={segment}
                        onChange={(e) =>
                          load("list", 0, undefined, e.target.value)
                        }
                      >
                        <option value="all">All saved profiles</option>
                        <option value="first">One visit in 90 days</option>
                        <option value="repeat">Two or more in 90 days</option>
                        <option value="recent">Visited in 30 days</option>
                      </select>
                    </label>
                    <span role="status">{data.matching} matching profiles</span>
                  </div>
                  {data.rows.length > 0 && (
                    <label className="profileSearch">
                      Search this page by customer reference or visible phone
                      digits
                      <input
                        type="search"
                        value={query}
                        onChange={(e) => search(e.target.value)}
                      />
                    </label>
                  )}
                  <small>Numbers are unverified. Messaging is disabled.</small>
                  {!data.rows.length && (
                    <p>
                      No profiles on this page. Customers can save a visit from
                      their paid QR receipt.
                    </p>
                  )}
                  {data.rows.length > 0 && !data.rows.some(matches) && (
                    <p role="status">No matching profiles on this page.</p>
                  )}
                  {data.rows.filter(matches).map((p) => (
                    <div key={p.id} className="crRow">
                      <div>
                        <b>Customer {p.id.slice(0, 8)}</b>
                        <small>
                          {p.suffix ? "••••••••" + p.suffix : "No phone"} ·{" "}
                          {p.offers ? "Offers requested" : "Offers off"}
                        </small>
                      </div>
                      <div>
                        {p.visits} visits ·{" "}
                        {p.visits >= 2
                          ? "Repeat"
                          : p.visits === 1
                            ? "One saved visit"
                            : "No recent visit"}
                        <small>
                          {p.latest && "Last visit " + date(p.latest)}
                        </small>
                      </div>
                    </div>
                  ))}
                  {(data.matching > 40 || offset > 0) && (
                    <div className="crActions">
                      <button
                        disabled={!offset}
                        onClick={() => load("list", offset - 40)}
                      >
                        Previous
                      </button>
                      <button
                        disabled={offset + 40 >= data.matching}
                        onClick={() => load("list", offset + 40)}
                      >
                        Next
                      </button>
                    </div>
                  )}
                </section>
              ) : (
                <section>
                  Saved profiles require a plan with profile access.{" "}
                  <Link href="/shops">Return to dashboard</Link>
                </section>
              )}
              <section>
                <h2>Privacy requests</h2>
                <small>
                  Open cases first · Customers see status changes in My visits
                  &amp; privacy.
                </small>
                {(data.caseCount > 40 || caseOffset > 0) && (
                  <div className="crActions">
                    <button
                      disabled={!caseOffset}
                      onClick={() =>
                        load(
                          "list",
                          offset,
                          undefined,
                          segment,
                          caseOffset - 40,
                        )
                      }
                    >
                      Previous requests
                    </button>
                    <span>
                      Page {caseOffset / 40 + 1} of{" "}
                      {Math.max(1, Math.ceil(data.caseCount / 40))}
                    </span>
                    <button
                      disabled={caseOffset + 40 >= data.caseCount}
                      onClick={() =>
                        load(
                          "list",
                          offset,
                          undefined,
                          segment,
                          caseOffset + 40,
                        )
                      }
                    >
                      Next requests
                    </button>
                  </div>
                )}
                {!data.cases.length && <p>No privacy requests.</p>}
                {data.cases.map((c) => (
                  <div key={c.id} className="crRow">
                    <div>
                      <b>Case {c.id.slice(0, 8)}</b>
                      <small>
                        {date(c.stamp)} ·{" "}
                        {c.profile
                          ? "Customer " + c.profile.slice(0, 8)
                          : data.canProfiles
                            ? "Profile removed"
                            : "Profile hidden"}
                      </small>
                    </div>
                    {c.resolved ? (
                      <span>Resolved {date(c.resolved)}</span>
                    ) : (
                      <button
                        onClick={() =>
                          load(
                            c.reviewed ? "resolve" : "review",
                            offset,
                            c.id,
                            segment,
                            c.reviewed ? 0 : caseOffset,
                          )
                        }
                      >
                        {c.reviewed ? "Mark resolved" : "Start review"}
                      </button>
                    )}
                  </div>
                ))}
              </section>
            </>
          )}
        </fieldset>
      </main>
    </Workspace>
  );
}
