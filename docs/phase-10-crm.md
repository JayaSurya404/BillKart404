# Phase 10 · Customer visits and privacy

## Local verification

Start Docker Desktop. In PowerShell from the active worktree root run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, then `pnpm dev`. Use http://127.0.0.1:3000 on the same browser throughout.

1. Open Shops → Customers as an owner. Previous orders should not generate profiles. Export counts only and verify the four numeric totals.
2. Use a paid test QR receipt in its original browser within 24 hours. Before dismissing it, choose Save this visit. If prompted, sign in in a separate tab, return and retry. Ignore this option to remain a guest. Save a second paid visit to check the repeat count.
3. Under Account → My visits & privacy, check the dates. Use only an authorized test mobile. Adding or replacing a phone must leave offers off. Opt in separately, withdraw and reload. No messages should be sent.
4. Use Download shop report and check that only the selected shop appears. Request privacy review. In the owner dashboard refresh, start review, then resolve after review. Check status in the customer account. Remove the disposable profile and verify the owner list updates on refresh and the payment remains in Finance.

## Design and contract

Migration 020 denies direct application access to CRM tables. Restricted PostgreSQL functions check the authenticated account or current owner. Shop-specific random profile IDs avoid exposing a global account ID to owners. Requests use private responses and the existing Supabase verification. Receipt proof combines the menu code and original HttpOnly menu cookie. A separate order guard prevents another account from reusing an already claimed receipt, including after deletion. Signed-in account identity is independent of phone entry.

- POST `/v1/privacy` via `/public-menu/privacy` accepts mine, visit, phone, remove_phone, opt_in, opt_out, access, grievance and erase. Visit requires code, attempt UUID and explicit visits-v1 consent. Phone and opt-in require their own consent. Profile mutations take a profile UUID and revision. Stale grants fail. Withdrawal and erasure can still proceed. An access action records a report request. The browser downloads a masked profile and up to 200 recent activity entries for that account at the selected shop.
- Indian mobiles normalize to +91 plus ten digits. Encrypted values use AES-GCM, a fresh nonce and profile-bound associated data. The last two digits are stored independently for display. No reverse phone lookup, OTP integration or outbound messaging. An offers preference alone cannot establish ownership or authorize delivery. Require verified destinations, fresh consent and appropriate release approvals before future campaigns.
- POST `/v1/shops/crm?shop_id=<uuid>` supports owner list, export, review and resolve. Exports return only total profiles, saved visits, repeat profiles and recent profiles. A visit means one explicitly saved paid receipt. Repeat means at least two visits within 90 days and recent means within 30 days. The owner view shows 40 profiles per page and 40 independently paginated review cases per page, open first. It omits email, order references, account IDs and full phone numbers. Reads, exports and transitions are audited. Only request status is recorded. Support correspondence is outside this release.
- Redis limits per account per minute are 45 self-service calls, 60 owner calls and five exports, in addition to existing identity throttles. Do not log request bodies or headers. Access logs are disabled in the local verification server. Validation errors on customer input use generic messages.

## Provisional retention and open gates

Visits age out 90 days after payment. Profiles and encrypted numbers expire 90 days after the latest save. The worker runs at startup and every ten minutes. Each pass processes up to 250 expired profiles and 500 rows per other table. Expired records are filtered on read. Consent activity remains for 90 days and unresolved grievances remain until resolved plus 90 days. Deletion clears the profile and visits immediately, leaving financial records and limited activity history. The receipt guard expires 24 hours after payment. Review backup expiry and access-audit retention separately.

Before production, confirm retention, staff roles, support and grievance contacts and have the bilingual draft and consent wording reviewed professionally. The local default is owner-only. No production privacy approval is claimed.

## Shop reports and privacy pagination

Apply migration 035 after 034, then restart the API and serve the matching web build. Refresh open tabs to retire the previous client that combined a single profile with account-wide activity in its download. Do not restore that download path. If a rollback is necessary, suspend report downloads and keep the schema, audit history and retention worker. Fix forward and verify owner and customer isolation before re-enabling downloads.

- Customer `access` checks the signed-in account, current profile revision and expiry, logs the access and returns only `profile` and `history`. The shop and account IDs constrain the query. Identical shop names do not merge activity. History includes retained events at that shop, including earlier activity if the customer enrolled again. Only grievances include a short case reference. Regenerate older files if a single-shop copy is needed.
- Customer `mine` accepts `offset` and returns `moreHistory` and up to 200 account events, newest first. Profile and visit lists remain unpaginated. The account screen still covers all shops.
- Owner list accepts `segment` (all, first, repeat or recent), `offset` and `case_offset`. First means exactly one saved visit in the window. The API filters before pagination and returns `matching` and `caseCount`. CSV exports and dashboard totals remain shop-wide. The existing plan gates and owner-only permissions still apply. Cases remain reviewable without profile access.
- Offsets are integers from 0 to 1000000. Concurrent changes can move entries between pages. Refresh to restart browsing. Masked profiles and activity are private and uncached. This update does not verify phone ownership, grant marketing rights or change retention.

Run `node tests/crm.mjs` with the local web server running. Chrome denied signed-out profile access and exports at 360 and 1280 px. The retention SQL test uses rollback-only records to check same-name shops, staff denial, 101 cases and 202 account events with tied timestamps. The API suite also checks stale revisions, replacement of a mobile number, withdrawn consent, expired entitlements and erasure. No customer consent was submitted on behalf of a tester.

## Original evidence and rollback

The signed-in test shop and customer pages opened empty. No existing sale was enrolled. Isolated PostgreSQL tests covered duplicate saves, unpaid and wrong-browser denial, cross-account and shop isolation, opt-out replay, request transitions, export restrictions and deletion without losing receipts. Run `Get-Content -Raw tests/retention.sql | docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U billkart -d billkart` locally for a rolled-back expiry check. The signed-out browser test used `$env:BILLKART_LIVE_TEST="1"` and `node tests/cash.mjs` to verify sign-in gating and zero records. Clear the flag with `Remove-Item Env:BILLKART_LIVE_TEST`. Browser consent, actual file downloads and deletion under a real customer account remain owner checks. The 16-token queue smoke test passed. CRM load capacity has not been measured.

For rollback pause enrollment and owner exports, protect the database and encryption key and revert app code to 7f2019f. Keep migration 020 data intact, preserve request handling and schedule identity.purge_crm() separately while the worker is unavailable. On restore, reapply migrations, reconcile pending requests and ensure withdrawn preferences and deleted profiles are never reactivated from a backup.
