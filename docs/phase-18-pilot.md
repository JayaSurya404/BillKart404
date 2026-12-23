# Phase 18 controlled merchant pilot

**Status — local rehearsal only.** No production approval, merchant enrolment, live charge, refund, settlement or external message. Resolve [infrastructure](phase-16-infrastructure.md) and [qualification](phase-17-resilience.md) gates before real traffic. Keep registration invitations private. Sales admission does not disable authentication, shop creation or menu browsing.

## Operator controls and API v1

Migration 030 adds a single deployment-owned policy. Without a row or in `closed` mode, inserts of orders, gateway orders, original bills and campaigns fail. In `pilot` mode only active, approved participants can start sales. New marketing campaigns remain blocked. Review previously queued work before switching modes. A pause stops intake, leaving existing orders, captures, credits and refunds available for reconciliation. It cannot recall provider requests already sent.

The local Compose bootstrap seeds `local` only when absent for existing development flows. Never run that bootstrap against shared environments. For an authorized deployment, the database operator must verify the database and backup, apply the versioned migration before the API update and inspect `SELECT mode FROM identity.pilot_policy`. Use a reviewed deployment change to set `pilot` only after approval. For emergency closure use the same change with `closed` and verify new intake is denied. Preserve the table, audit trail and triggers during application rollback. Do not revert to unrestricted development mode.

```sql
INSERT INTO identity.pilot_policy(mode) VALUES('closed')
ON CONFLICT(singleton) DO UPDATE SET mode=excluded.mode;
```

1. Sign in with administrator MFA and open `/operations`. Check mode, shop name and UUID. Review open finance issues and validate owner membership. Approval alone does not enrol a shop.
2. After completing the checklist below, select **Activate pilot** and attest readiness. This is an operator declaration, not automated KYC. Do not upload identity documents. Limit the cohort to five simultaneous shops. Start with one and expand to 3–5 after observing a peak period.
3. Refresh after every change. Check the count and order totals. Use **Pause pilot sales** to halt intake for one shop. Suspension also clears activation. Reinstatement requires a separate activation.
4. Review the actor and shop in the operations audit trail. Record the reason, time and next review in the restricted support log.

`POST /v1/shops/operations` accepts `pilot_activate` with shop UUID, current revision and boolean `readiness_confirmed=true`, or `pilot_pause` with shop and revision. Missing confirmation returns 422. Existing MFA, throttling and revision checks apply. Refresh on 409. The normal report adds pilot_mode, pilot_count and a nullable pilot per row. The latter contains active, started, orders, paid, gateway, gross and refunded. Counts cover orders created since first admission, including resumed service. Gross uses received orders and refunds include processed amounts only, both in paise. Gateway counts require a recorded gateway payment. These figures exclude standalone invoices and do not prove settlement.

## Daily pilot monitoring

Open **Operations → Pilot monitoring** with an MFA administrator session. Choose today or one of the preceding 30 IST calendar days and select **View pilot report**. The report covers enrolled and paused shops only. A local installation with no pilot participants correctly has no rows. Viewing this report does not enable sales.

- Count paid orders by receipt time in Asia/Kolkata, restricted to orders created since first admission. Gross is before refunds. Processed refunds are attributed to the original payment day, even when returned later. The unresolved count covers queued, pending and review refunds against those payments. Exclude standalone invoices. Use provider records for settlement confirmation.
- Kitchen counts include paid, tokened orders still awaiting collection across all days. Check the oldest payment with the merchant before escalating. A pause does not clear the backlog. Current support and finance flags appear alongside the shop ID. Use that ID in the merchant directory to open a case, review history or pause intake.
- Refresh at the start and end of each peak period. Record IST time, shop alias, affected workflow, observed delay, staff feedback, issue owner and next review in the restricted support log. Recheck with the merchant before closing. Page results are separate snapshots. Restart from page one after changes or an IST date rollover.

Migration 040 adds a receipt index and the administrator-only report function. Apply before updating the API. For rollback restore the prior web and API builds, then retire the unused function and index in a reviewed migration. Preserve the policy, enrolments and audit records.

The v1 operations POST accepts `{"action":"pilot_monitor","days_back":0,"offset":0}`. Each audited read returns day, observed, more and up to 20 shops ordered by name and ID. Amounts are in paise. No customer or transaction identifiers are returned. The API and database require MFA administrator access. The regular operations throttle applies.

## Merchant handover

- Recruit willing merchants. Obtain signed terms and KYC confirmation through the approved provider. Record only completion and a restricted evidence reference. Agree on business hours, support contact, permitted tenders and who may authorize returns.
- Confirm Tamil and English menu names, prices, offers, opening hours and availability. Assign individual cashier and kitchen accounts. Practice staff revocation. Never share owner credentials.
- Mount tamper-evident QR stands at the correct counters. Scan each on two merchant-approved phones, check the HTTPS host, shop, counter and sample total. Replace mismatched stands immediately.
- Rehearse guest and assisted orders. For cash, collect tender before confirming and show change. For external UPI or a terminal, check the merchant payment record and select the correct external tender. For integrated payments wait for verified capture. Never accept screenshots. Match the paid token to the kitchen and receipt, reconnect after network loss and check for duplicates.
- Give customers a non-messaging option. Keep WhatsApp unavailable until provider, template, verified consent and delivery checks pass. Verify opt-out before any approved send.

## Peak shift and support

At opening, at each peak and at close, refresh Operations. Record order and paid count deltas, gross, refunds, gateway counts, unresolved flags, missing kitchen updates and merchant feedback. Check the finance view by tender and verify actual drawer cash. Keep merchant feedback anonymized. No customer phone numbers, keys or payment screenshots in support records.

| Severity | Action | Closure |
| --- | --- | --- |
| Critical — incorrect charge, tenant exposure, lost order or data | Pause affected intake, open finance review where relevant, notify incident lead through approved channels and follow Phase 17 recovery | Reconcile all affected references and obtain explicit clearance before resuming |
| High — missing paid token or repeated checkout failure | Open support case, refresh durable order history and compare counter and kitchen. Avoid retrying a charge | Reproduce on the affected device and verify recovery through a peak period |
| Routine — wording, menu or training issue | Record reproducible steps and assign an owner | Retest and obtain merchant confirmation |

Use one restricted entry per issue with shop alias, IST shift, device, expected and observed outcome, severity, assigned owner, next check, resolution evidence and merchant confirmation. Never mark a case resolved from a successful page load alone.

## Live verification gate

The gateway currently accepts test keys only. A separately reviewed live integration, authorized environment and explicit amount and refund approval are required. Do not substitute live keys in local development. For each approved low-value test, match server capture, order total, unique token and receipt. Check the refund at the provider and in the ledger, then match gross less refunds, fees and taxes with the actual bank settlement and obtain merchant confirmation. Investigate variances before expanding.

For every shop record the physical QR result, device delivery, authentic transaction, refund, settlement, messaging choice, feedback and defect closure across multiple peaks. Leave unobserved outcomes pending. Phase 19 requires separate authorization.

## Local evidence

Run `pnpm infra` then `Get-Content tests/pilot.sql -Raw | docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U billkart -d billkart` in isolated development. The transaction rolls back. Madurai Pilot Tiffin recorded an 8,500 paise sale with two partial cash returns of 1,500 and 500 paise during pause. The report counted one paid order and 2,000 paise returned. A separate 21-shop pagination check used a temporary test capacity of 25 within the same rollback transaction. The local policy and actual pilot limit were unchanged. Salem Meals was approved but could not sell. Tests check missing policy, role and MFA denial, stale changes, admission limit, suspension, retained totals and blocked orders, gateway inserts and invoices. Run `node tests/operations.mjs` with local servers to check signed-out denial. A real signed-in administrator and physical merchant devices remain required for final acceptance.

### Local verification

Use the [local restart commands](phase-16-infrastructure.md#local-restart) from the worktree root after `pnpm infra` applies migration 040. Run the rollback test above, then open http://127.0.0.1:3000/operations. Without administrator MFA the report must be unavailable. With MFA select **View pilot report**, switch from Today to Yesterday and refresh. Expect the selected IST date with no participants on an empty local pilot. Do not activate real shops for this check.
