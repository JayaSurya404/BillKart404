# Phase 08a · Product variants

## Decision and contract

The existing product remains the standard serving. Each variant is a separately priced product with its own UUID and stock switch. Guests see a separate row such as Filter Coffee · Large. Hiding a category or base product hides all its variants. Marking a serving sold out affects only that serving. This step covers one level of variants. Modifiers and counted inventory remain in the delivery register.

Migration 008 adds an optional immutable parent_id to the owner GET and POST /v1/shops/menu?shop_id={uuid} product contract. Omit it or use null for a base product. Send the same parent on every variant edit. Use revision 0 for creation and the returned revision for updates. Duplicate sibling names and stale revisions return 409. An invalid parent or category returns 422. A composite foreign key keeps variants in their parent's shop and category, including on category moves. Owner policies, audit events and cache version changes apply to both kinds of row.

Public v1 clients continue using product UUIDs and integer paise. Menu reads, quotes and cash submission use the same visibility and bilingual naming rules. Paid tickets retain the submitted snapshot through later edits. The existing 40-line cart limit counts variants separately.

## Local verification

Run `pnpm infra` with the application stopped, then `pnpm verify` and `pnpm dev`. Use another terminal for the browser and concurrency checks.

- Migration replay and all 27 API cases passed, including duplicate labels, nested and foreign parents, category moves, hidden products, availability, price mismatch and kitchen snapshots.
- `node tests/cash.mjs` used an isolated shop in Chrome at 320 px. Standard and Large Coffee totalled ₹57.50. Reload and unpaid expiry passed. The Kaveri cart regression passed at 320, 390 and 1280 px.
- `uv run --frozen python tests/live_queue.py` processed 16 Large Idli orders with up to eight database connections. Token uniqueness, change, retries, Redis delivery and transitions passed. Production capacity and physical devices remain unverified.
- Owner check pending. In Manage menu, add Large to Filter Coffee with a Tamil label and price. Reload and edit it, check both servings on the guest menu, then sell out only Large and refresh the guest menu.

## Rollback

Stop writes and back up the database and encryption key before migration. Keep services offline while replaying migrations because earlier scripts temporarily restore previous menu functions. To roll back, restore the pre-008 backup with Phase 8 commit 8a2529f and invalidate local menu cache entries before reopening. If new orders exist, preserve them and reconcile changes before restoring or use a forward fix. Older code can expose variants as standalone products.
