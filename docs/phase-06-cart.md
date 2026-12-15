# Phase 6 · Guest cart and total validation

From D:\BillKart404 with Docker running, use `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, `pnpm verify` and `pnpm dev`. Use the enabled local customer link from Manage menu.

## Contract and limits

Migration 005 adds a scoped product lookup. The public menu now includes product IDs and uses a new Redis row cache namespace. POST /v1/public/menu/{code}/quote takes a lines array of 1–40 distinct products. Each line contains id (UUID) and quantity (integer 1–99). Additional fields including prices are rejected. The guest browser posts through /public-menu/{code} on the configured local origin.

The API checks the current link, visibility, availability and India-time hours in one PostgreSQL snapshot. An open shop returns status open and total_paise. Paused, closed and unavailable responses have a null total. Invalid carts return 422, revoked links 404 and throttled requests 429. Redis enforces the existing guest limits plus 30 checks per visitor and 600 per link per minute. Quotes bypass the menu cache and do not reserve inventory, place an order or process a payment.

Browser storage holds product IDs and quantities keyed by menu code. Revoking and re-enabling a link starts a new cart. Clearing a cart removes its key. Storage is local to the browser profile and persists across reloads. Concurrent tabs can overwrite each other. Storage failure leaves an in-memory cart. Totals are estimates until checked, and changes require a new check.

## Verification

1. On the local Kaveri menu add two Filter Coffees and one Ginger Tea. Reload and check ₹60. Decrease coffee to one and check ₹37.50.
2. Select Check total. With the test shop paused, expect a pause message. Switch to Tamil and remove both items.
3. For the same fixture set `$env:BILLKART_TEST_MENU` to the UUID after /s/ and run `node tests/cart.mjs`. Chrome passed at widths 320, 390 and 1280. Database tests use rolled-back transactions to exercise open, closed, unavailable, paused, foreign products and revocation.
4. A local smoke run through the web proxy with two concurrent workers returned 12 paused results with null totals, p50 30.3 ms and maximum 57.2 ms. Production capacity remains unmeasured.

## Rollback

Stop the app processes and restore Phase 5 at f4e5dbf. Retain the additive SQL function and original Phase 5 function. The old app ignores guest cart keys. No order or payment data needs migration.
