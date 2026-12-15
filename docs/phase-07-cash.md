# Phase 7 · QR cash at counter

From D:\BillKart404 with Docker running, use `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, `pnpm verify` and `pnpm dev`. The existing local sign-in and enabled test menu are required for manual verification.

## Decisions and contract

Migration 006 stores the original lines, immutable shop price snapshot, source, method and pending fulfilment separately from receipt. Cash orders reserve no inventory. The server derives unpaid, expired or paid from the database clock and recorded receipt. A 15-minute expiry requires no background job. Cash confirmation is a staff record, never a gateway capture. No payment provider, invoice number, fulfilment action or external message is involved.

POST /v1/public/menu/{code}/cash takes a random attempt UUID and 1–40 lines with id, quantity and expected price in paise. The database checks the active link, India-time opening interval, pause, visibility, availability, quantities and current prices under a shared menu lock. It totals from database prices. Duplicate IDs or stale input cannot create an order. Redis adds limits of 6 submissions per visitor and 120 per link per minute to the Phase 5 limits.

The browser stores the pending request locally before submission. Retry with the same attempt and identical contents after connection loss. The database serializes attempts and enforces a unique link and attempt pair. A request containing only attempt reads the existing record, even after link revocation. A ten-character reference is for counter lookup only. Protect the local browser profile as the attempt allows receipt lookup. Separate tabs or devices can submit distinct attempts. Status refresh is manual.

POST /v1/shops/counter?shop_id={uuid} requires verified identity and current owner, manager or cashier membership. Send reference for lookup. Include integer tender in paise only after collecting cash. The row lock serializes confirmations. The database checks expiry and tender, computes change and records the staff identity and time. A matching retry by the same employee returns the saved receipt. Conflicting confirmations return 409. Missing or inaccessible records return 404. Successful staff actions are audited. No direct table grants.

## Verification

1. At http://127.0.0.1:3000/shops note the test shop's schedule and pause state. Temporarily allow orders during the current India-time interval. Save and refresh the guest menu.
2. Add a ₹22.50 Filter Coffee, check the total, choose cash and copy the unpaid reference.
3. In Cash counter look it up. A ₹20 tender must prevent confirmation. With ₹50 expect ₹27.50 change. Confirm only for a local test record. Return to the guest page and check status. Restore the original shop settings.
4. Run `node tests/cash.mjs` against the local build for a disposable PostgreSQL fixture and Chrome submission, reload and expiry checks. The fixture backdates only its own test record and removes its rows. Run `uv run --frozen pytest -q` for rolled-back cashier receipt, conflicting retries, access denial, price and stock checks.

The signed-in staff browser confirmation requires manual verification. Production throughput and simultaneous-device load remain unmeasured. No live money was collected.

## Rollback

Stop accepting orders, reconcile outstanding references and back up the database. Stop the local servers and restore Phase 6 at dd84a5b. Preserve the cash table and audit records. The older build has no cash lookup screen. Revoke execute on cash_submit and cash_counter from bk_identity if retiring the feature.
