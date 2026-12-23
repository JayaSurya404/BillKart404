# Phase 15 direct local sponsorships

Use pnpm infra and pnpm dev. Open /operations then Local sponsorships. This is first-party plain text only. No remote images, external redirects, ad scripts, payments or provider calls.

## Approval and delivery

POST /v1/shops/sponsorships requires current administrator status and MFA. List uses offset and returns 20 entries. Create requires an id, sponsor, headline, details, exact advertising category, six-digit shop PIN code and offset-aware start and end in the creative object. Approve and reject require a different administrator. Stop is terminal. Submit changes as new creatives. Decisions and reads are audited.

LOCAL_SPONSORS defaults to false on the API. Keep it off until authorized. A platform operator must confirm merchant agreements and approved categories before provisioning identity.sponsor_agreements in a reviewed change. Record each shop UUID, its current settings revision, verified business PIN, permitted advertising category and agreement expiry. The runtime role cannot grant eligibility. Recheck agreements after profile changes. No customer location is requested.

Only a regular public menu with matching items and an empty cart can show the placement. The earliest ending eligible banner wins. Suspended shops and counter links are excluded. Checks repeat every 15 seconds while visible and on tab return. Stopping a creative blocks subsequent requests immediately. A displayed banner may remain until the next check. Expiry and checks use server schedule boundaries. Failure hides the placement. The API uses a separate bounded database pool and Redis request limits.

## Measurement and tests

POST /sponsored accepts action, menu code and optional creative id. The server supplies a random HttpOnly path-scoped cookie only on an offer. It passes no other cookies, account or order data. The API scopes the random identifier to the shop. New cookies expire at the next IST midnight. A half-visible placement records one impression, details expansion records at most one click. Unique shop, visitor and IST day keys cap delivery. Resetting cookies or using another browser can reset this limit. Counts are operational indicators, unsuitable for invoicing. The cleanup loop removes prior-day visitor rows in batches of 5000 every ten minutes. Aggregate daily counts remain.

Run tests/sponsorships.sql with psql in the local test database. Use LOCAL_SPONSORS=true only in the isolated API process for node tests/sponsorships.mjs. This browser test creates a disposable test shop and removes it afterwards. Run node tests/cash.mjs for checkout regression. Restart the API without the flag afterwards. No production load claim.

For rollback disable LOCAL_SPONSORS and restart the API, then revert the web and API build. Preserve restricted tables, audit and aggregate evidence. Keep visitor cleanup running until all short-lived rows have expired.

## Daily reporting and frequency

Apply migration 039 after 038 before starting the matching API and web app. The v1 admin response includes `more`, schedule stage, matching shop count and up to seven IST days of activity including today. Daily rows aggregate all shops and omit days without activity. The lifetime totals are unchanged. Matching shops require a public menu and an agreement covering the start or current moment, matching the current profile revision, category and PIN. Suspended shops are excluded. This is potential reach. Actual display still requires approval, the serving flag, a visible menu and the frequency check. Use Refresh for current status.

Reusing a create ID with the same creator and exact copy and schedule returns the current list without inserting another record. A changed payload conflicts. The browser retains the retry ID only while this page stays mounted. Check the list before resubmitting after a reload. Shop-based visitor keys survive QR rotation. For any installation already serving ads, disable serving through an IST day boundary when changing key scope to avoid counting an old menu-scoped visitor twice. Keep serving disabled during rollback and restore the prior web and API together. Preserve totals and audit records.

Local checks covered duplicate submissions, suspended shops, 20 versus 21 rows, daily totals and independent review in rollback SQL. Chrome verified a disposable placement, one impression and click, suppression after QR rotation, cart exclusion, failure during browsing and disappearance after stop. The signed-in MFA administrator saw serving disabled and an empty list after cleanup. A second independent administrator and merchant authorization are still needed for a real browser approval. No ad network is configured.

### Local restart

Run each block from `D:\BillKart404\.codex\campaigns` in its own PowerShell terminal after the frozen install, migrations and build.

```powershell
docker compose up -d --wait
$env:LOCAL_SPONSORS='false'
$env:WA_SEND_ENABLED='false'
$env:WA_OFFER_VERIFICATION='false'
uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
```

```powershell
pnpm --dir apps/web exec next start -H 127.0.0.1 -p 3000
```

```powershell
pnpm --dir apps/admin exec next start -H 127.0.0.1 -p 3001
```

### Isolated regression

Use only a disposable local test environment. Run these three blocks separately, then stop the test servers. They use the local database with a temporary shop and agreement.

```powershell
$env:LOCAL_SPONSORS='true'
$env:WEB_ORIGIN='http://127.0.0.1:3015'
$env:WA_SEND_ENABLED='false'
$env:WA_OFFER_VERIFICATION='false'
$env:MESSAGING_PASSWORD=''
$env:RAZORPAY_KEY_ID=''
uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8015 --no-access-log
```

```powershell
$env:NEXT_PUBLIC_API_ORIGIN='http://127.0.0.1:8015'
$env:NEXT_PUBLIC_WEB_ORIGIN='http://127.0.0.1:3015'
pnpm --dir apps/web exec next dev -H 127.0.0.1 -p 3015
```

```powershell
$env:BILLKART_SPONSOR_TEST='1'
node tests/sponsorships.mjs
```
