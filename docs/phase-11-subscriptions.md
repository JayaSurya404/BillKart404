# Phase 11 · Subscriptions and entitlements

## Decision 021

A shop starts on Starter. Its owners retain operational and financial access, CRM counts and grievance handling. Guest privacy requests stay available. PostgreSQL checks the current membership, plan flags and time on each protected CRM request. Only eligible owners receive masked profiles or count exports. No raw contact data is unlocked. No entitlement cache can prolong access.

A plan is immutable once published. Retire it to prevent new enrolment and publish new terms separately. The built-in seven-day, 20-credit trial is for local testing. One voluntary trial per shop across plans, no automatic conversion. Cancellation immediately ends local access. A paid cancellation remains pending until independently verified. The test integration uses monthly INR plans, one unit and twelve cycles. A verified pending renewal can use the configured grace period after the last paid interval. No grace on trials. Credits are period grants, expire without rollover and cannot be spent from the browser. Campaign reservation and consumption belong to the later campaign phase. No launch terms are approved.

## API v1

- POST `/v1/shops/plans` requires a verified administrator with AAL2. Use action list, publish or retire. Publish accepts name, integer paise, trial and grace in days, credits, profiles and exports flags and optional provider plan ID. Trial-only plans require zero price. Retire takes the plan UUID. Admin actions are audited.
- POST `/v1/shops/subscription?shop_id=<uuid>` requires shop ownership. Use list, trial or subscribe with plan id for enrolment, or cancel with the current subscription id. Returns access, deadline, credit balance, recent grants, published plans and verification state. Refresh for a pending hosted checkout. A stale action returns 409. Provider preflight failure returns 503. Private responses bypass caches and writes use the same-origin merchant proxy.
- POST `/v1/gateway/webhook` verifies the raw signature and stores only the subscription event ID digest and binding. A wake triggers independent reads. Duplicate events, invoice IDs, payment IDs and duplicate period starts cannot mint extra credits. A redirect grants nothing.

The worker uses a two-minute lease and checks every five minutes or on wake, retrying failed verification after 90 seconds. Only the configured Test Mode shop is eligible. [Subscription creation](https://razorpay.com/docs/api/payments/subscriptions/create-subscription/) uses an opaque request ID. After an ambiguous POST the worker searches at most 1,000 subscriptions for that exact reference. If unresolved, keep enrolment blocked and have the operator reconcile the request against the dashboard before any repair. Never blindly repeat creation. [Invoice verification](https://razorpay.com/docs/api/payments/subscriptions/fetch-invoices/) requires matched subscription, captured payment, INR price, no refunds and a valid period. [Cancellation](https://razorpay.com/docs/api/payments/subscriptions/cancel-subscription/) requires a subsequent provider read. An outage cannot extend a verified deadline. Provider changes can lag until reconciliation.

## Verification

1. Start Docker Desktop. From D:\BillKart404 run `pnpm infra` then `pnpm dev`. Sign in at http://127.0.0.1:3000 and open Shops → Customers. Check Starter hides profile rows and export while privacy cases remain accessible.
2. Open Shops → Subscription. Start the local trial and refresh twice. Expect one grant and 20 credits. Reopen Customers and check masked profiles and count exports. Cancel only after testing because the trial cannot restart. Check Starter, zero available credits, retained history and billing access.
3. Open http://127.0.0.1:3001 after MFA. Manage subscription plans → publish a zero-paise trial with a distinct name and positive duration, then retire it. Existing enrolments keep their terms.
4. Run `pnpm verify`, `Get-Content tests/subscriptions.sql -Raw | docker compose exec -T postgres psql -X -U billkart -d billkart`, `node tests/subscriptions.mjs`, `uv run --frozen python tests/live_queue.py`, `node tests/cash.mjs` and `node tests/cart.mjs` with BILLKART_TEST_MENU set to the local public menu UUID. SQL checks roll back and cover admin MFA policy, duplicate credit entries, grace boundaries, retirement and expiry. Browser subscription tests cover signed-out mobile access. The queue regression exercises eight concurrent claims and 16 sequential tokens. No subscription load or capacity claim.

## Sandbox evidence · 18 December 2026

The Test Mode APIs recovered from HTTP 401. An MFA administrator published the verified monthly ₹100 test plan with three grace days and 20 credits. The owner approved ending the one-time trial. The test account returned to Starter with no usable credits. No customer notifications were requested.

- UPI checkout produced one matching ₹100 captured payment and paid invoice. The worker activated access and granted 20 credits. The accelerated renewal remained unpaid across three attempts. No extra credits were granted. Cancellation was verified through the provider API and database.
- A second Test Mode subscription using [Razorpay’s subscription test card](https://razorpay.com/docs/payments/subscriptions/test/) activated with a separate ₹100 capture. The accelerated card renewal failed with `card_mandate_current_cycle_allowed_debit_exceeds`. Hosted UPI recovery paid the outstanding invoice. The provider reported two paid cycles, each linked to a distinct captured, unrefunded ₹100 payment. This verifies recovery, while unattended renewal on a real billing date remains untested.
- Reconciliation now records contiguous prepaid periods immediately. Rechecking both invoices retained exactly two grants. The owner screen showed coverage to 18 February 2027 IST and 20 available credits. The next 20 were dated 18 January 2027 IST. Cancellation immediately downgraded access and zeroed available credits. Both provider subscriptions ended cancelled with no next charge. Historical grants remain auditable.
- The original webhook listed subscription event names with false values. Enabled all ten in Test Mode while retaining four payment/order events. Readback confirmed 14 enabled. Ten distinct signed subscription events were received across the two mandates. Local replay of the same signed bytes and event IDs returned 200 without duplicate grants. An unsigned public request returned 400 and the public readiness path returned 404.
- Grace boundaries were checked in rollback SQL. No live charges or live provider changes. Launch pricing, trial length, business billing details and production verification remain separate.

## Repeating the webhook test

1. Start the app and Docker Desktop. Keep the approved Test Mode webhook in [Razorpay Dashboard](https://dashboard.razorpay.com/) → Account & Settings → Webhooks. Verify its secret matches local configuration without printing it. Confirm the desired event flags are enabled.
2. From the repo root run `uv run --frozen python scripts/sandbox_hook.py --check-replay` with the existing Windows ngrok configuration. The pinned official Docker image uses the configuration read-only. It avoids the obsolete system client and leaves Windows protection enabled. Only the signed webhook route is forwarded. Omit the replay option for normal sandbox use.
3. Verify delivery using a genuine test event. The temporary listener stops after 30 minutes. To end early use `docker ps --filter name=billkart-test-hook-` and stop the specific test container with `docker stop <container-name>`. The tunnel was stopped after this test. During downtime the API continues polling eligible subscriptions. Recheck webhook status before another run.

## Balance and renewal checks

Apply 036 after 035 and restart the API before updating the owner page. The v1 owner response now reports available credits net of eligible reservations, a separate `reserved` count and `period_start` on recent grants. The dates distinguish prepaid periods recorded at the same time. During a verification delay both counts show zero until reconciliation. No hold is released by reading the balance. Refresh after a change. Grace keeps permitted CRM access without extending a credit period.

The worker rejects expired leases. A webhook wake or first cancellation during a claim queues one immediate follow-up instead of waiting for the normal polling interval. A failed check without another wake retains the 90-second backoff. An ambiguous creation still uses request lookup on retry.

Local rollback tests in `tests/subscriptions.sql` and `tests/campaigns.sql` cover non-owner denial, delayed checks, stale leases, cancellation during verification and credit availability moving from 20 to 5 and back to 20 after consent withdrawal. No provider events were generated. No open paid mandate exists in this local database. Unattended renewal still requires a separately authorized sandbox mandate and a second automatic capture with a distinct paid invoice and exactly one additional grant. Recheck replay and cancellation before launch. Pricing, trial duration and billing details remain owner decisions.

To roll back, pause new reservations and the worker, retain all history and the additive recheck column, restore the prior app and the four matching function definitions from 021 only. Reconcile pending checks before resuming. Keep credit display disabled until balances agree with reservations.

## Recovery

Stop the API and worker before replaying migrations. Back up PostgreSQL and reconcile outstanding provider mandates separately. To disable new sales retire paid plans. If rolling back application code keep the 021 CRM gate and block older CRM routes until compatible checks are restored. Preserve subscriptions, event digests, audit and credit history. Reapply migrations with `pnpm infra` while offline, run SQL checks and verify Starter restrictions before reopening.
