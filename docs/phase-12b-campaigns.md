# Phase 12B promotional campaigns

Local work only. No outbound transport, credit spending or provider metrics. This worktree has an isolated database. The local Madurai Malli Tiffin House mock profile belongs to the existing tester. No administrator roles were copied.

## Contract and limits

Migration 027 adds private campaign tables. POST /v1/shops/campaigns?shop_id=UUID accepts owner actions list, request, reserve and stop. POST /v1/shops/campaign-review accepts MFA administrator actions list, approve, reject, stop, halt and resume. A creator cannot review their own request. Use action and offset (25 per page), plus id for individual operations. Request also requires template (lowercase letters, digits and underscores), scheduled (timestamp with offset) and cap (1–1000). Reuse the request UUID on network retries. A changed payload with that UUID conflicts. Access failures return 401 or 403, state conflicts 409 and invalid inputs 422.

Provisional local rules allow 30 days ahead, 09:00 to before 20:00 IST and seven days between promotions per shop profile. Page counts describe internal requests only. A CRM offers checkbox alone never qualifies. The database matches verified consent to the current revision. Profile changes remove audience links. Owner refresh recalculates holds and expires stale schedules. Per-shop locking serializes reservations. Global stop releases holds and resume never revives stopped campaigns.

Pricing stays unset. The messaging role can confirm only a matching pending challenge. No runtime grant allows adding marketing templates. Before enabling dispatch, verify the consent flow with an authorized tester, confirm sender and multi-merchant eligibility, approve templates and pricing, revalidate all gates at send time, deduplicate sends and reconcile signed delivery events to usage. Each external test needs an explicitly opted-in recipient and owner authorization. No capacity or live delivery claim.

## Consent and request totals

Apply migration 037 after 036, then deploy the matching API before the UI. Campaign responses include `totals` across all pages for the current shop or, with independent administrator MFA, across shops. Counts include awaiting review, approved, reserved, expired, stopped and rejected. They count internal requests only. Totals scan the scoped history on refresh. No throughput claim.

The local flag `WA_OFFER_VERIFICATION` defaults to false and is independent of order sends. Only enable with an approved test sender, allowlisted test number and working signed webhook. POST /v1/privacy with action `verify_offers`, profile, revision and consent `wa-offers-v1` requires a signed-in customer, matching shop, current saved mobile and requested offers. A separate throttle limits requests. An unavailable flow returns 409. The response contains the business number and a single-use message for the customer to send manually. Do not log or share the code. Replacing it invalidates the previous one. No automatic reply.

The signed inbound path checks the configured account, sender, test number, keyed saved number match, code digest, revision and ten-minute window. Verification expires after at most 30 days or earlier with the profile. This is a provisional test limit. The privacy response exposes only verifiedUntil for this check. A CRM revision change invalidates pending and verified state. STOP withdraws WhatsApp eligibility across that sender and removes audience links. The general CRM request remains separate. Check consent again before any future dispatch. The existing ten-minute privacy task removes expired challenges and confirmations. Keep STOP handling active even with verification disabled.

Local rollback SQL covered cross-account and shop denial, invalid sender and number, stale timestamp, replay, revision change, reservation release, STOP and request totals. Browser checks covered signed-out access and origin rejection. No real marketing challenge or delivery was tested. For rollback switch off verification, halt campaigns, preserve STOP handling and audit history and revert the UI before the API. Do not restore eligibility from old unverified rows.

### Local startup

From `D:\BillKart404\.codex\campaigns` use two PowerShell terminals after the frozen installs and build.

```powershell
docker compose up -d --wait
$env:WA_SEND_ENABLED='false'
$env:WA_OFFER_VERIFICATION='false'
uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
```

```powershell
pnpm --dir apps/web exec next start -H 127.0.0.1 -p 3000
```

## Local verification

Run pnpm infra, then pnpm verify and pnpm dev. Run node tests/campaigns.mjs with Chrome available. Pipe tests/campaigns.sql into docker compose exec -T postgres psql -X -U billkart -d billkart. Fixtures roll back. In a disposable database two simultaneous requests for 15 credits each with a grant of 20 produced one hold for 15.

The SQL regression checks a filter coffee request, rejection of insufficient assurance, independent approval, owner stop and refusal to reopen. The reviewer fixture rolls back. This verifies database authorization only. Signed-in browser review with a separate MFA administrator remains outstanding. The persistent mock shop has a separate owner-stopped request.

Sign in, select or create a local test shop and open WhatsApp campaigns. Request a template tomorrow at 10 am IST. Refresh and stop it. Check that 8 pm is refused. A separate MFA administrator is needed for independent review.

For rollback, halt requests, remove campaign routes and navigation, then revert to the prior build. Remove the marketing_withdraw trigger from identity.customers before retiring its function. Retain restricted records and audit history pending a reviewed cleanup.
