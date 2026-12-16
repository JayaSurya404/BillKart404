# Phase 08c · Fixed pack weights

## Decision and v1 contract

Each product or variant has its own optional weight. Existing products stay count-based. A price covers one pack. Quantities count whole packs, and each chosen modifier applies once per pack. A 250 g pack at ₹125.50 ordered twice weighs 500 g and costs ₹251 before modifiers. Custom-weight billing remains in Phase 9.

Migration 010 adds nullable weight_grams to identity.products, retaining owner RLS, audit and version triggers. The owner GET and POST /v1/shops/menu product contract accepts null for each or a strict integer from 1 to 1,000,000 grams for a pack. Use explicit null to clear a weight. Older edits omitting weight on a weighted row return 409. The editor converts up to three kg decimals into integer grams. Labels normalize to g below 1,000 g and kg otherwise.

Public menu rows include weight_grams and bilingual names with pack labels. Redis uses the v4 menu namespace. Saved cart keys include the selected weight, leaving existing count-based keys intact. Quote and cash lines must carry the current weight for a weighted product. Stale or missing weights result in an unavailable quote or a 409 at submission, even when the price is unchanged. Cash snapshots preserve grams and labels for the receipt and kitchen. Existing attempts retain their original snapshot.

## Verification

Run `pnpm infra` with services stopped, then `pnpm verify` and `pnpm dev`. In another terminal run `node tests/cash.mjs` and `uv run --frozen python tests/live_queue.py`.

- Migration replay and 34 API tests passed, covering invalid weights, tenant restrictions, exact 1.005 kg labels, stale weights, price checks and immutable kitchen labels.
- Chrome at 320 px blocked a saved 500 g Mysore Pak after a change to 250 g. Two reselected packs and three coffee lines totalled ₹348.50. Reload, unpaid expiry and cart checks at 320, 390 and 1280 px passed.
- The queue exercise processed 16 customized 1 kg orders with up to eight connections. Receipts, retries, change, kitchen names, tokens, Redis delivery and transitions passed. Production capacity and physical devices remain unverified.
- Owner verification pending. In Manage menu save a fixed pack in grams, add a variant in kilograms, reload and check each price. In the guest menu add two packs, check the total weight and price, then change the weight and refresh the guest menu.

## Rollback

Back up the database and encryption key before changing schema. Stop new orders and finish pending attempts. Hide weighted products and variants before reverting because earlier clients omit pack labels. Stop services, return to 5330868 and run `pnpm infra` to restore the prior checkout and menu functions. Preserve the weight column and order snapshots. Reapply migration 010 and verify labels before relisting packs.
