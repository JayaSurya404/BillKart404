# Phase 6 order lifecycle

Branch `codex/phase-06-order-lifecycle` uses migration 015. Owner review pending. No production changes or provider calls.

## Counter and kitchen

Open Shops → Cash counter → New counter bill with an owner, manager or cashier account. Counter orders use the published shop menu, including hours, schedules, variants, add-ons, fees and offers. No customer phone, login or nickname is required. Staff and guest carts use separate browser keys. Save or print the reference before starting another bill. To reopen a bill, look up the reference at the same shop.

| Current state | Allowed action | Result |
| --- | --- | --- |
| Pending | Counter staff record cash tender before expiry | Receipt, change, token and kitchen entry |
| Pending | Counter staff cancel with reason | No payment due, holds released |
| Pending | 15 minutes elapse | Expired and released automatically |
| Paid, preparation has not started | Owner or manager cancels with reason | Remove from queue, restore deducted units and preserve paid receipt and token. Cash return requires separate handling |
| Paid → Preparing → Ready | Kitchen or counter staff advance one step | No backward steps or cancellation after preparation starts |
| Ready | Counter staff mark collected | Leaves active queue |

Paid cancellations keep the original payment state. The app cannot issue refunds yet. Reconcile cash separately until the financial workflow is available. The print action produces a cash bill, without a tax invoice number. External payment recording, gateway capture and drawer reconciliation remain separate work.

Existing token allocation uses the shop's Daily reset in IST, initially midnight for new profiles. It assigns a unique number per shop and business day at payment. Changing the cutoff can move subsequent sales to another business date. Existing dates and tokens stay intact. Cancellation preserves history and never recycles a token.

## Authenticated API v1

POST under `/v1/shops/{action}?shop_id=<uuid>`. Existing Supabase session and role checks apply.

- `assisted` accepts an empty object to load the published menu code, role and shop name. Send code and order with the existing cash request fields. Repeat the attempt to recover the same staff bill. Recovery checks the creator. Each staff member can have up to 40 active unpaid assisted orders per shop.
- `counter` retains reference lookup and tender confirmation. Receipts include source (staff or qr), method, cancellation time, stage and payment status. Cash collection only accepts cash orders.
- `cancel` requires reference, expected stage (pending or paid) and reason (duplicate, entry, unavailable or customer). Conflicting transitions fail. The database records the actor and reason and clears any pickup nickname.
- `stock` accepts product id, revision (zero for first save) and units (0–999999 or null for unlimited). Owner only. Menu reads include the stock map. A stale revision or reducing below active holds returns 409.

## Reservation decisions

Stock counts individual products or variants, including fixed packs. A blank count disables tracking. The owner enters on-hand units including unpaid reservations. Quotes do not hold stock. Submission sums quantities across modifier combinations and checks live availability under a shop transaction lock. Indexed unexpired pending orders supply holds, so cleanup lag cannot delay release. Payment deducts once, saving the quantities for cancellation. Cancellation also releases offer capacity. Redis stores menu rows separately from live availability. Endpoints recheck on submission. On a busy shop the transaction lock and per-request aggregation need load measurement.

## Verification and recovery

From D:\BillKart404 with Docker Desktop running, use `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, then `pnpm dev`. Run `pnpm verify` before starting the local servers.

- Local API checks include cross-shop and role denials, midnight and 04:00 IST boundaries, stale stock, payment method overrides, pre-preparation cancellation, retries and token retention.
- `uv run --frozen python tests/live_queue.py` with the API running produced 16 unique consecutive tokens and Redis delivery. Eight simultaneous attempts across two counters reserved exactly one last unit. Racing payment against cancellation produced one winner. A separate local PostgreSQL restart preserved aggregate order counts, totals and token counts and sums.
- `node tests/cash.mjs` exercised a disposable shop in Chrome, including sold-out stock, expiry, interrupted response recovery and unauthenticated staff denial. `tests/cart.mjs` passed at 320, 390 and 1280 pixels. Production capacity, signed-in counter UI and physical printing remain unverified.

For owner verification, use a test shop within opening hours. Set a product to one unit, make a staff bill, verify sold out in a refreshed guest menu, cancel unpaid and verify release. Repeat with cash tender and check change, token, print preview and kitchen stages. Confirm reset preference and restore the original stock setting.

Prefer a forward fix. To roll back, suspend order and inventory writes, settle pending orders, reconcile cancelled cash and stock, and back up PostgreSQL and keys. Retain migration 015 data. Earlier functions ignore cancellations and reservations. Keep checkout, counter and kitchen offline on c8eaf0a. Reapply the full migrations and verify isolation, stock counts, cancelled receipts and active queue before reopening.
