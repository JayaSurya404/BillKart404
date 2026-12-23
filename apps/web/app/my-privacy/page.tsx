"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Brand } from "../brand";
import { privacy } from "../visit";
import "../customers/customers.css";

type Profile = {
  id: string;
  shop: string;
  revision: number;
  until: string;
  visits: string[];
  offers: boolean;
  verifiedUntil: string | null;
  suffix: string | null;
};
type Event = {
  id: string;
  kind: string;
  shop: string;
  stamp: string;
  notice: string;
  reviewed: string | null;
  resolved: string | null;
};
type Mine = { moreHistory: boolean; profiles: Profile[]; history: Event[] };
const date = (s: string) =>
  new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
const labels: Record<string, string> = {
  visit_saved: "Visit saved",
  offer_verified: "WhatsApp offers verified",
  offer_requested: "WhatsApp verification requested",
  offer_stopped: "WhatsApp offers stopped",
  opt_in: "Offers requested",
  opt_out: "Offers disabled",
  phone: "Phone saved · offers reset",
  remove_phone: "Phone removed · offers reset",
  erase: "Profile deleted",
  access: "Masked access report",
  grievance: "Privacy request",
};
function OfferVerification({ profile: p }: { profile: Profile }) {
  const [challenge, show] = useState<{ number: string; message: string }>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  useEffect(() => {
    if (!challenge) return;
    const timer = setTimeout(() => show(undefined), 600000);
    return () => clearTimeout(timer);
  }, [challenge]);
  if (p.verifiedUntil)
    return <p>WhatsApp verified until {date(p.verifiedUntil)} IST.</p>;
  return (
    <>
      <p>
        Optional WhatsApp test for this shop only. Use your saved number ending
        in {p.suffix}. Reply STOP to withdraw. Verification lasts up to 30 days.
      </p>
      <button
        disabled={busy}
        onClick={async () => {
          wait(true);
          fail(false);
          show(undefined);
          try {
            show(
              await privacy<{ number: string; message: string }>({
                action: "verify_offers",
                profile: p.id,
                revision: p.revision,
                consent: "wa-offers-v1",
              }),
            );
          } catch {
            fail(true);
          } finally {
            wait(false);
          }
        }}
      >
        {busy
          ? "Checking…"
          : challenge
            ? "Replace verification code"
            : "Verify WhatsApp for shop offers"}
      </button>
      {error && (
        <p role="status">
          Verification unavailable. Only the configured test shop and test
          number can verify. You can still withdraw permission.
        </p>
      )}
      {challenge && (
        <p role="status">
          Send the exact message below to +{challenge.number} in WhatsApp within
          10 minutes, then refresh. Never forward this code.
          <br />
          <code style={{ overflowWrap: "anywhere" }}>{challenge.message}</code>
        </p>
      )}
    </>
  );
}
export default function Preferences() {
  const [mine, set] = useState<Mine>(),
    [offset, page] = useState(0),
    [busy, wait] = useState(true),
    [message, tell] = useState("");
  async function run(p?: Profile, action?: string, phone?: string, start = 0) {
    if (busy) return;
    wait(true);
    tell("");
    try {
      if (p && action) {
        const result = await privacy<{ profile?: unknown; history?: unknown }>({
          action,
          phone,
          profile: p.id,
          revision: p.revision,
          consent: ["opt_in", "phone"].includes(action)
            ? "visits-v1"
            : undefined,
        });
        if (action === "access") {
          if (!result.profile || !Array.isArray(result.history))
            throw Error("Report unavailable");
          const report = { profile: result.profile, history: result.history };
          const link = document.createElement("a");
          link.href = URL.createObjectURL(
            new Blob([JSON.stringify(report, null, 2)], {
              type: "application/json",
            }),
          );
          link.download = "my-masked-privacy-report.json";
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        }
      }
      set(await privacy<Mine>({ action: "mine", offset: start }));
      page(start);
      if (action) tell(labels[action]);
    } catch (e) {
      set(undefined);
      tell(
        e instanceof Error && e.message === "401"
          ? "Sign in to manage your visits."
          : e instanceof Error && e.message === "422"
            ? "Check the mobile number and retry."
            : "Could not confirm. Refresh to check current settings.",
      );
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    let active = true;
    privacy<Mine>({ action: "mine" })
      .then((x) => {
        if (active) set(x);
      })
      .catch(() => {
        if (active) tell("Sign in or refresh to load your visits.");
      })
      .finally(() => {
        if (active) wait(false);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <main className="privacyPage crm">
      <header>
        <Brand />
        <Link href="/account">My account</Link>
      </header>
      <h1>My visits &amp; privacy</h1>
      <p>
        Only visits you save appear here. Guest checkout always works without a
        customer profile. <Link href="/privacy">Read the draft notice</Link>
      </p>
      <div className="crActions">
        <button disabled={busy} onClick={() => run()}>
          Refresh
        </button>
        {!mine && <Link href="/login">Sign in</Link>}
      </div>
      {message && <p role="status">{message}</p>}
      {mine && (
        <fieldset disabled={busy}>
          {!mine.profiles.length && (
            <section>
              <h2>No saved visits</h2>
              <p>
                Use “Save this visit” on a paid QR receipt within 24 hours to
                start.
              </p>
            </section>
          )}
          {mine.profiles.map((p) => (
            <section key={p.id + p.revision}>
              <h2>{p.shop}</h2>
              <p>
                Profile expires {date(p.until)} IST unless you save another
                visit.
              </p>
              <details>
                <summary>{p.visits.length} saved visits</summary>
                {p.visits.map((v, i) => (
                  <div key={i}>{date(v)} IST</div>
                ))}
              </details>
              <h3>
                {p.suffix
                  ? "Mobile ending " + p.suffix + " · Unverified"
                  : "Optional mobile"}
              </h3>
              <p>
                Store your mobile encrypted for this shop. The owner sees only
                the last two digits. Adding or changing a number turns offers
                off.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const value = String(new FormData(form).get("phone"));
                  form.reset();
                  void run(p, "phone", value);
                }}
              >
                <label>
                  Indian mobile number
                  <input
                    type="tel"
                    autoComplete="off"
                    name="phone"
                    required
                    maxLength={32}
                  />
                </label>
                <button>
                  I agree · {p.suffix ? "Replace" : "Store"} number
                </button>
              </form>
              {p.suffix && (
                <>
                  <button onClick={() => run(p, "remove_phone")}>
                    Remove number
                  </button>
                  <h3>Promotional offers · {p.offers ? "Requested" : "Off"}</h3>
                  <p>
                    Optional permission for future shop promotions. Delivery is
                    disabled. Saving a number alone does not verify it.
                  </p>
                  {p.offers && <OfferVerification profile={p} />}
                  <button
                    onClick={() => run(p, p.offers ? "opt_out" : "opt_in")}
                  >
                    {p.offers
                      ? "Withdraw permission"
                      : "I agree to future shop offers"}
                  </button>
                </>
              )}
              <h3>Privacy requests</h3>
              <p>
                Download this masked profile and up to 200 recent activity
                entries for this shop only. You can also ask the owner to review
                a privacy request and track its status below.
              </p>
              <div className="crActions">
                <button onClick={() => run(p, "access")}>
                  Download shop report
                </button>
                <button onClick={() => run(p, "grievance")}>
                  Request privacy review
                </button>
              </div>
              <details>
                <summary>Delete this profile</summary>
                <p>
                  Immediately remove saved visits, mobile number and offer
                  permission at this shop. Financial records and the limited
                  request log remain.
                </p>
                <button className="danger" onClick={() => run(p, "erase")}>
                  Confirm deletion
                </button>
              </details>
            </section>
          ))}
          <section>
            <h2>Consent &amp; request history</h2>
            <small>Account activity across all shops · India time</small>
            {(offset > 0 || mine.moreHistory) && (
              <div className="crActions">
                <button
                  disabled={!offset}
                  onClick={() =>
                    run(undefined, undefined, undefined, offset - 200)
                  }
                >
                  Newer activity
                </button>
                <span>Page {offset / 200 + 1}</span>
                <button
                  disabled={!mine.moreHistory}
                  onClick={() =>
                    run(undefined, undefined, undefined, offset + 200)
                  }
                >
                  Older activity
                </button>
              </div>
            )}
            {mine.history.map((e) => (
              <div className="crRow" key={e.id}>
                <div>
                  <b>
                    {labels[e.kind]} · {e.shop}
                  </b>
                  <small>
                    {date(e.stamp)} · {e.notice}
                  </small>
                  {e.kind === "grievance" && (
                    <small>
                      Case {e.id.slice(0, 8)} ·{" "}
                      {e.resolved
                        ? "Resolved " + date(e.resolved)
                        : e.reviewed
                          ? "In review"
                          : "Open"}
                    </small>
                  )}
                </div>
              </div>
            ))}
          </section>
        </fieldset>
      )}
    </main>
  );
}
