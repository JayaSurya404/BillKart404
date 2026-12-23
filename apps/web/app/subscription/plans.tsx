"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Workspace } from "../workspace";
import "../customers/customers.css";

type Plan = {
  id: string;
  name: string;
  paise: number;
  trial: number;
  grace: number;
  credits: number;
  profiles: boolean;
  exports: boolean;
  paid?: boolean;
};
type State = {
  plans: Plan[];
  access: string;
  id?: string;
  name?: string;
  used: boolean;
  phase: string;
  until?: string;
  checked?: string;
  credits: number;
  reserved: number;
  cancelling: boolean;
  delayed: boolean;
  sandbox: boolean;
  checkout?: string;
  history: {
    stamp: string;
    units: number;
    period_start: string;
    period_end: string;
  }[];
};
function date(value: string) {
  return (
    new Date(value).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    }) + " IST"
  );
}
async function request(admin: boolean, body: object): Promise<State> {
  const shop = new URLSearchParams(location.search).get("shop") ?? "";
  const res = await fetch(
    "/merchant?action=" +
      (admin ? "plans" : "subscription&shop=" + encodeURIComponent(shop)),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
    },
  );
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
export function Plans({ admin }: { admin: boolean }) {
  const [data, set] = useState<State>(),
    [busy, wait] = useState(true),
    [error, fail] = useState("");
  const report = useCallback(
    (e: unknown) => {
      const code = e instanceof Error ? e.message : "";
      fail(
        code === "401"
          ? "Sign in and refresh."
          : code === "403"
            ? admin
              ? "Administrator access and a verified authenticator are required."
              : "Only the shop owner can manage plans."
            : code === "409"
              ? "Plan unavailable or already changed. Refresh to check."
              : code === "422"
                ? "Check the plan fields and trial length."
                : "Unable to verify. Refresh before retrying. Paid plans require Razorpay sandbox access.",
      );
    },
    [admin],
  );
  useEffect(() => {
    let active = true;
    request(admin, { action: "list" })
      .then((x) => {
        if (active) set(x);
      })
      .catch((e) => {
        if (active) report(e);
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, [admin, report]);
  async function change(body: object) {
    wait(true);
    fail("");
    try {
      set(await request(admin, body));
      return true;
    } catch (e) {
      set(undefined);
      report(e);
      return false;
    } finally {
      wait(false);
    }
  }
  return (
    <Workspace page={admin ? "plans" : "subscription"}>
      <main className="wrap crm">
        <small>{admin ? "Administrator" : "Shop owner"} · Test mode</small>
        <h1>{admin ? "Subscription plans" : "Subscription"}</h1>
        <p>
          {admin
            ? "Publish a new plan to change terms. Retiring a plan stops new enrolments and preserves existing terms."
            : "Starter includes orders, billing, financial records and privacy requests. Trials end automatically. No live charges."}
        </p>
        <fieldset disabled={busy}>
          <div className="crActions">
            <button onClick={() => change({ action: "list" })}>
              {busy ? "Checking…" : "Refresh"}
            </button>
            {error && <Link href="/account">Account</Link>}
          </div>
          {error && <p role="alert">{error}</p>}
          {data && !admin && (
            <>
              <div className="crStats">
                <section>
                  <small>Current access</small>
                  <strong style={{ textTransform: "capitalize" }}>
                    {data.access}
                  </strong>
                  {data.name}
                </section>
                <section>
                  <small>Available credits</small>
                  <strong>{data.credits}</strong>
                  {data.delayed
                    ? "Credits paused until verification."
                    : data.reserved > 0
                      ? data.reserved + " reserved for campaigns."
                      : "Unused credits expire each period."}
                </section>
              </div>
              {data.id && (
                <section aria-live="polite">
                  <h2>
                    {data.cancelling
                      ? "Cancellation pending"
                      : data.phase === "trial"
                        ? "Trial in progress"
                        : "Sandbox · " + data.phase}
                  </h2>
                  {data.until && (
                    <p>
                      {data.access === "grace"
                        ? "Grace ends"
                        : "Access through"}{" "}
                      {date(data.until)}
                    </p>
                  )}
                  {data.checked && <p>Last verified {date(data.checked)}</p>}
                  {data.delayed && (
                    <p role="alert">
                      Verification delayed. Refresh later or contact the
                      administrator.
                    </p>
                  )}
                  {data.checkout && (
                    <p>
                      <a href={data.checkout} rel="noreferrer" target="_blank">
                        Continue to Razorpay test checkout ↗
                      </a>
                    </p>
                  )}
                  {data.phase !== "trial" && (
                    <p>
                      Refresh to check provider confirmation. Access requires a
                      verified payment.
                    </p>
                  )}
                  {!data.cancelling && (
                    <button
                      className="danger"
                      onClick={() => {
                        if (
                          confirm(
                            "End premium access immediately? Unused credits will expire. Trials cannot restart.",
                          )
                        )
                          void change({ action: "cancel", id: data.id });
                      }}
                    >
                      Cancel {data.phase === "trial" ? "trial" : "subscription"}
                    </button>
                  )}
                </section>
              )}
              {!!data.history.length && (
                <details>
                  <summary>Credit history</summary>
                  {data.history.map((h) => (
                    <div className="crRow" key={h.stamp + h.period_start}>
                      <b>
                        +{h.units} · {date(h.stamp)}
                      </b>
                      <small>
                        {date(h.period_start)} to {date(h.period_end)}
                      </small>
                    </div>
                  ))}
                </details>
              )}
            </>
          )}
          {data && admin && (
            <section>
              <h2>New plan</h2>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const f = new FormData(form);
                  if (
                    await change({
                      action: "publish",
                      name: f.get("name"),
                      paise: Number(f.get("paise")),
                      trial: Number(f.get("trial")),
                      grace: Number(f.get("grace")),
                      credits: Number(f.get("credits")),
                      profiles: f.has("profiles"),
                      exports: f.has("exports"),
                      provider: f.get("provider") || null,
                    })
                  )
                    form.reset();
                }}
              >
                <label>
                  Plan name
                  <input required name="name" maxLength={48} />
                </label>
                <label>
                  Razorpay test plan ID
                  <input name="provider" placeholder="Blank for trial only" />
                </label>
                {(
                  [
                    ["paise", "Monthly price in paise", 10000000],
                    ["trial", "Trial days", 90],
                    ["grace", "Grace days", 14],
                    ["credits", "Credits per period", 100000],
                  ] as const
                ).map(([key, label, max]) => (
                  <label key={key}>
                    {label}
                    <input
                      name={key}
                      type="number"
                      required
                      defaultValue={0}
                      min={0}
                      max={max}
                    />
                  </label>
                ))}
                <label>
                  <input type="checkbox" name="profiles" />
                  Masked profiles
                </label>
                <label>
                  <input type="checkbox" name="exports" />
                  Count exports
                </label>
                <button>Publish test plan</button>
              </form>
            </section>
          )}
          {data && <h2>{admin ? "Published plans" : "Available plans"}</h2>}
          {data?.plans.map((p) => (
            <section key={p.id}>
              <div className="crRow">
                <h2>{p.name}</h2>
                <b>
                  {p.paise
                    ? "₹" + (p.paise / 100).toFixed(2) + " / month · 12 cycles"
                    : "Free trial only"}
                </b>
              </div>
              <p>
                {[
                  p.profiles && "Masked profiles",
                  p.exports && "Count exports",
                  p.trial > 0 && p.trial + " trial days",
                  p.paise > 0 && p.grace + " grace days",
                  p.credits + " credits per period",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {admin ? (
                p.id === "00000000-0000-4000-8000-000000000011" ? (
                  <small>Built-in local test plan</small>
                ) : (
                  <button
                    onClick={() => {
                      if (confirm("Stop offering this plan?"))
                        void change({ action: "retire", id: p.id });
                    }}
                  >
                    Retire plan
                  </button>
                )
              ) : (
                !data.id && (
                  <div className="crActions">
                    {p.trial > 0 &&
                      (data.used ? (
                        <small>Trial already used</small>
                      ) : (
                        <button
                          onClick={() => change({ action: "trial", id: p.id })}
                        >
                          Start {p.trial}-day trial
                        </button>
                      ))}
                    {p.paid &&
                      (data.sandbox ? (
                        <button
                          onClick={() => {
                            if (confirm("Create a 12-cycle test subscription?"))
                              void change({ action: "subscribe", id: p.id });
                          }}
                        >
                          Subscribe in test mode
                        </button>
                      ) : (
                        <small>Test checkout unavailable</small>
                      ))}
                  </div>
                )
              )}
            </section>
          ))}
        </fieldset>
      </main>
    </Workspace>
  );
}
