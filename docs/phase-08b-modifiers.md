# Phase 08b · Optional modifiers

## Decision and v1 contract

Migration 009 attaches an optional choice to one serving (base product or variant) by shop and product UUID. Owners configure each serving independently. A choice can be selected once per serving. Choices are independent, with no mandatory groups or mutual exclusion rules. Use a variant for an alternative size.

- Owner GET /v1/shops/menu includes modifiers. POST a record with kind "modifier", id, product_id, revision, name, tamil, price_paise, active and available. The price is a surcharge of 0–9,999,999 paise. Use revision 0 for creation and the returned revision for edits. The product is immutable. Hide a choice with active=false or mark it sold out with available=false. RLS restricts edits to owners. Writes generate audit events and increment the public menu version.
- Public v1 menu rows include active modifiers with id, name, tamil, price and available. Redis menu keys use v3 to separate earlier responses. Quote and cash lines accept an optional modifiers array of up to eight distinct UUIDs. Sorted IDs and the product ID identify a configuration in the cart. Existing plain carts and pending plain attempts remain valid. The web route allows 20 KiB for up to 40 configurations with up to 99 servings each.
- Quote calculates per-serving prices from current menu data. Cash submission rechecks product, shop, modifier membership, availability and combined unit price in PostgreSQL. Invalid combinations fail closed. Snapshots store the bilingual label and individual surcharges. Kitchen tickets display the combined name. Retrying an accepted attempt returns the original receipt.

## Local checks and limits

Run `pnpm infra` while stopped, then `pnpm verify` and `pnpm dev`. Run the following checks in another terminal.

- 28 API tests passed including cache invalidation, denial across shops, duplicate and unrelated choices, stale prices, sold-out choices and retry consistency.
- `node tests/cash.mjs` exercises standard Coffee, Large Coffee and Large with extra milk and no sugar at 320 px. The ₹97.50 cart survived reload and the unpaid order expired correctly. Guest cart checks passed at 320, 390 and 1280 px.
- `uv run --frozen python tests/live_queue.py` exercised 16 paid Large Idli orders with ghee across eight connections, including retries, change, tokens and Redis updates. This local run does not establish production capacity.
- Owner verification pending. In Manage menu add a free and a paid modifier to a serving. Check Tamil, compare plain and customized totals, then sell out the paid choice and refresh the guest menu. Physical devices remain unverified.

## Rollback

Back up the database and encryption key before migration. Stop new submissions and finish pending attempts before rollback. Stop services, return to 861e55c and run `pnpm infra` to restore the earlier menu and checkout functions. Retain the modifier table and order snapshots. Earlier clients ignore modifier selections in saved carts, so ask testers to review their carts before ordering. Replay migration 009 before enabling modifiers again.
