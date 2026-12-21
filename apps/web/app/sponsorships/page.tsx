"use client";
import { useState, useEffect } from "react";

import { Workspace } from "../workspace";
import "../customers/customers.css";

type Row = {
  id: string;
  sponsor: string;
  headline: string;
  details: string;
  category: string;
  pin: string;
  starts: string;
  ends: string;
  state: string;
  reviewable: boolean;
  impressions: number;
  clicks: number;
};
type Report = { enabled: boolean; rows: Row[] };
const format = (s: string) =>
  new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
async function call(body: object): Promise<Report> {
  const r = await fetch("/merchant?action=sponsorships", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!r.ok)
    throw Error(
      [401, 403].includes(r.status)
        ? "Sign in as an administrator with MFA."
        : r.status === 409
          ? "Check the schedule or refresh to see the latest decision."
          : r.status === 422
            ? "Check the text, PIN and IST date range."
            : "Request unavailable. Refresh to confirm status.",
    );
  return r.json();
}
export default function Sponsorships() {
  const [data, set] = useState<Report>(),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [offset, page] = useState(0);
  useEffect(() => {
    let active = true;
    call({ action: "list" })
      .then((r) => {
        if (active) set(r);
      })
      .catch((e) => {
        if (active) warn(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  async function run(
    action: string,
    id?: string,
    creative?: object,
    next = offset,
  ) {
    if (busy) return;
    if (
      ["approve", "reject", "stop"].includes(action) &&
      !confirm(
        action === "approve"
          ? "Confirm that the sponsor authorized this exact copy and category. Approve this banner?"
          : "Confirm " + action + "? This decision is final.",
      )
    )
      return;
    wait(true);
    warn("");
    try {
      set(await call({ action, id, creative, offset: next }));
      page(next);
      return true;
    } catch (e) {
      warn(e instanceof Error ? e.message : "Refresh to check status.");
      set(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <Workspace page="sponsorships">
      <main className="wrap crm">
        <small>Super Admin · Guest menus</small>
        <h1>Local sponsorships</h1>
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={busy}>
          <button onClick={() => run("list")}>Refresh</button>
          {data && (
            <>
              <p role="status">
                {data.enabled
                  ? "Serving enabled for matching agreements"
                  : "Serving disabled"}{" "}
                · One impression per shop per browser each IST day.
              </p>
              <section>
                <h2>Submit a text banner</h2>
                <p>
                  Use authorized copy only. A different administrator must
                  review it. Targeting matches the merchant agreement’s PIN and
                  advertising category.
                </p>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    const field = (k: string) => String(f.get(k)).trim();
                    if (
                      await run(
                        "create",
                        crypto.randomUUID(),
                        {
                          sponsor: field("sponsor"),
                          headline: field("headline"),
                          details: field("details"),
                          category: field("category"),
                          pin: field("pin"),
                          starts: field("starts") + ":00+05:30",
                          ends: field("ends") + ":00+05:30",
                        },
                        0,
                      )
                    )
                      form.reset();
                  }}
                >
                  <label>
                    Sponsor
                    <input name="sponsor" required maxLength={60} />
                  </label>
                  <label>
                    Headline
                    <input name="headline" required maxLength={90} />
                  </label>
                  <label>
                    Offer details
                    <input name="details" required maxLength={280} />
                  </label>
                  <label>
                    Advertising category
                    <input name="category" required maxLength={40} />
                  </label>
                  <label>
                    Shop PIN code
                    <input
                      name="pin"
                      inputMode="numeric"
                      pattern="[1-9][0-9]{5}"
                      required
                    />
                  </label>
                  <label>
                    Starts · IST
                    <input name="starts" type="datetime-local" required />
                  </label>
                  <label>
                    Ends · IST
                    <input name="ends" type="datetime-local" required />
                  </label>
                  <button>Submit for review</button>
                </form>
              </section>
              <section>
                <h2>Banner activity</h2>
                {!data.rows.length && <p>No banners on this page.</p>}
                {data.rows.map((x) => (
                  <article className="crRow" key={x.id}>
                    <div>
                      <small>
                        {x.state.toUpperCase()} · {x.pin} · {x.category}
                      </small>
                      <h3>
                        {x.sponsor} · {x.headline}
                      </h3>
                      <p>{x.details}</p>
                      <small>
                        {format(x.starts)} – {format(x.ends)} IST
                      </small>
                      <p>
                        {x.impressions} impressions · {x.clicks} details clicks
                      </p>
                      <div className="crActions">
                        {x.reviewable && (
                          <>
                            <button onClick={() => run("approve", x.id)}>
                              Approve
                            </button>
                            <button onClick={() => run("reject", x.id)}>
                              Reject
                            </button>
                          </>
                        )}
                        {["pending", "approved"].includes(x.state) && (
                          <button
                            className="danger"
                            onClick={() => run("stop", x.id)}
                          >
                            Stop
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
                <div className="crActions">
                  <button
                    disabled={!offset}
                    onClick={() =>
                      run("list", undefined, undefined, offset - 20)
                    }
                  >
                    Previous
                  </button>
                  Page {offset / 20 + 1}
                  <button
                    disabled={data.rows.length < 20}
                    onClick={() =>
                      run("list", undefined, undefined, offset + 20)
                    }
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
