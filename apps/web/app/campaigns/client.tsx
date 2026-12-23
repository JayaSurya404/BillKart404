"use client";
import { useState, useEffect } from "react";

import { Workspace } from "../workspace";
import "../customers/customers.css";

type Row = {
  id: string;
  shop: string;
  template: string;
  scheduled: string;
  cap: number;
  status: string;
  held: number;
};
type State = {
  rows: Row[];
  totals: Record<
    | "total"
    | "awaiting"
    | "approved"
    | "reserved"
    | "expired"
    | "stopped"
    | "rejected",
    number
  >;
  eligible: number;
  available: number;
  price: number | null;
  halted: boolean;
};
async function request(admin: boolean, body: object): Promise<State> {
  const shop = new URLSearchParams(location.search).get("shop") ?? "";
  const r = await fetch(
    "/merchant?action=" +
      (admin
        ? "campaign-review"
        : "campaigns&shop=" + encodeURIComponent(shop)),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "Check the schedule, review status, verified audience and credits. Refresh before retrying."
        : r.status === 429
          ? "Too many requests. Retry shortly."
          : r.status === 403 || r.status === 401
            ? admin
              ? "Sign in as an administrator with MFA."
              : "Sign in as the shop owner."
            : "Request unavailable. Refresh to check status.",
    );
  return r.json();
}
export function Campaigns({ admin = false }: { admin?: boolean }) {
  const [data, set] = useState<State>(),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [offset, page] = useState(0);
  useEffect(() => {
    let active = true;
    request(admin, { action: "list" })
      .then((r) => {
        if (active) set(r);
      })
      .catch((e) => {
        if (active) warn(e.message);
      });
    return () => {
      active = false;
    };
  }, [admin]);
  async function run(action: string, fields: object = {}, next = offset) {
    if (busy) return;
    if (
      ["halt", "resume", "approve", "reject", "stop"].includes(action) &&
      !confirm(
        action === "halt"
          ? "Stop every campaign and release all holds? Resuming will not restart them."
          : "Confirm " + action + "? No WhatsApp messages will be sent.",
      )
    )
      return;
    wait(true);
    warn("");
    try {
      const result = await request(admin, { action, ...fields, offset: next });
      set(result);
      page(next);
      return true;
    } catch (e) {
      warn(e instanceof Error ? e.message : "Refresh to check the request.");
      set(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <Workspace page={admin ? "campaign-review" : "campaigns"}>
      <main className="wrap crm">
        <small>WhatsApp · {admin ? "Administrator" : "Shop owner"}</small>
        <h1>{admin ? "Campaign review" : "Promotional campaigns"}</h1>
        <p>
          Delivery is off. Approval does not send messages. Sending requires
          approved templates, an eligible sender, customer consent and confirmed
          pricing.
        </p>
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={busy}>
          <div className="crActions">
            <button onClick={() => run("list")}>Refresh</button>
            {admin && data && (
              <button
                className="danger"
                onClick={() => run(data.halted ? "resume" : "halt")}
              >
                {data.halted ? "Resume requests" : "Emergency stop all"}
              </button>
            )}
          </div>
          {data?.halted && <p role="status">All campaigns stopped.</p>}
          {data && !admin && (
            <>
              <div className="crStats">
                <section>
                  <small>Verified opt-ins now</small>
                  <strong>{data.eligible}</strong>
                </section>
                <section>
                  <small>Available campaign credits</small>
                  <strong>{data.available}</strong>
                </section>
                <section>
                  <small>Credits per message</small>
                  <strong>{data.price ?? "Pending"}</strong>
                </section>
              </div>
              <section>
                <h2>Request a campaign</h2>
                <p>
                  Choose a time in the next 30 days, from 9 am to before 8 pm
                  IST. One promotion per eligible profile every seven days.
                </p>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    if (
                      await run(
                        "request",
                        {
                          template: f.get("template"),
                          scheduled: f.get("scheduled") + ":00+05:30",
                          cap: Number(f.get("cap")),
                          id: crypto.randomUUID(),
                        },
                        0,
                      )
                    )
                      form.reset();
                  }}
                >
                  <label>
                    Marketing template name
                    <input
                      required
                      name="template"
                      pattern="[a-z0-9_]{1,80}"
                      maxLength={80}
                      placeholder="Template name only"
                    />
                  </label>
                  <label>
                    Requested time · IST
                    <input required type="datetime-local" name="scheduled" />
                  </label>
                  <label>
                    Recipient limit
                    <input
                      name="cap"
                      required
                      type="number"
                      min={1}
                      max={1000}
                      defaultValue={10}
                    />
                  </label>
                  <button disabled={data.halted}>Request review</button>
                </form>
              </section>
            </>
          )}
          {data && (
            <section>
              <h2>{admin ? "Shop requests" : "Campaign history"}</h2>
              <p>
                All pages · {data.totals.total} requests ·{" "}
                {data.totals.awaiting} awaiting review · {data.totals.approved}{" "}
                approved · {data.totals.reserved} reserved ·{" "}
                {data.totals.stopped} stopped · {data.totals.rejected} rejected
                · {data.totals.expired} expired
              </p>
              <p>
                Delivery and spending reports are unavailable. Reserved credits
                have not been spent.
              </p>
              {!data.rows.length && <p>No requests on this page.</p>}
              {data.rows.map((x) => (
                <article className="crRow" key={x.id}>
                  <div>
                    <small>
                      {x.shop} ·{" "}
                      {new Date(x.scheduled).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </small>
                    <b>{x.template}</b>
                    <p>
                      {x.status} · Up to {x.cap} recipients · {x.held} credits
                      held
                    </p>
                  </div>
                  <div className="crActions">
                    {admin && x.status === "requested" && (
                      <>
                        <button onClick={() => run("approve", { id: x.id })}>
                          Approve request
                        </button>
                        <button onClick={() => run("reject", { id: x.id })}>
                          Reject
                        </button>
                      </>
                    )}
                    {!admin && x.status === "approved" && (
                      <button
                        disabled={
                          !data.price || !data.eligible || !data.available
                        }
                        onClick={() => run("reserve", { id: x.id })}
                      >
                        Reserve credits
                      </button>
                    )}
                    {["requested", "approved", "reserved"].includes(
                      x.status,
                    ) && (
                      <button
                        className="danger"
                        onClick={() => run("stop", { id: x.id })}
                      >
                        Stop
                      </button>
                    )}
                  </div>
                </article>
              ))}
              <div className="crActions">
                <button
                  disabled={!offset}
                  onClick={() => run("list", {}, offset - 25)}
                >
                  Previous
                </button>
                <span>Page {offset / 25 + 1}</span>
                <button
                  disabled={data.rows.length < 25}
                  onClick={() => run("list", {}, offset + 25)}
                >
                  Next
                </button>
              </div>
            </section>
          )}
        </fieldset>
      </main>
    </Workspace>
  );
}
