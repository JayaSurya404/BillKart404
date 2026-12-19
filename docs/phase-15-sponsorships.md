# Phase 15 direct local sponsorships

Use pnpm infra and pnpm dev. Open /operations then Local sponsorships. This is first-party plain text only. No remote images, external redirects, ad scripts, payments or provider calls.

## Approval and delivery

POST /v1/shops/sponsorships requires current administrator status and MFA. List uses offset and returns 20 entries. Create requires an id, sponsor, headline, details, exact advertising category, six-digit shop PIN code and offset-aware start and end in the creative object. Approve and reject require a different administrator. Stop is terminal. Submit changes as new creatives. Decisions and reads are audited.

LOCAL_SPONSORS defaults to false on the API. Keep it off until authorized. A platform operator must confirm merchant agreements and approved categories before provisioning identity.sponsor_agreements in a reviewed change. Record each shop UUID, its current settings revision, verified business PIN, permitted advertising category and agreement expiry. The runtime role cannot grant eligibility. Recheck agreements after profile changes. No customer location is requested.

Only a regular public menu with matching items and an empty cart can show the placement. The earliest ending eligible banner wins. Suspended shops and counter links are excluded. Checks repeat every 15 seconds while visible and on tab return. Stopping a creative blocks subsequent requests immediately. A displayed banner may remain until the next check. Expiry and checks use server schedule boundaries. Failure hides the placement. The API uses a separate bounded database pool and Redis request limits.

## Measurement and tests

POST /sponsored accepts action, menu code and optional creative id. The server supplies a random HttpOnly path-scoped cookie only on an offer. It passes no other cookies, account or order data. The API scopes the random identifier to the menu. A half-visible placement records one impression, details expansion records at most one click. Unique shop, visitor and IST day keys cap delivery. Resetting cookies, changing QR codes or using another browser can reset this limit. Counts are operational indicators, unsuitable for invoicing. The cleanup loop removes prior-day visitor rows in batches of 5000 every ten minutes. Aggregate daily counts remain.

Run tests/sponsorships.sql with psql in the local test database. Use LOCAL_SPONSORS=true only in the isolated API process for node tests/sponsorships.mjs. This browser test creates a disposable test shop and removes it afterwards. Run node tests/cash.mjs for checkout regression. Restart the API without the flag afterwards. No production load claim.

For rollback disable LOCAL_SPONSORS and restart the API, then revert the web and API build. Preserve restricted tables, audit and aggregate evidence. Keep visitor cleanup running until all short-lived rows have expired.
