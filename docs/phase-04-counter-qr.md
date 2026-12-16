# Phase 4 · Counter QR management

## Owner workflow

In Manage menu open Customer menu & counter QRs. Enable the main menu if needed. Add a named counter and select its QR to open, download as SVG or print a bilingual poster. Replace QR rotates the code and optionally changes the name. Revoke counter affects only the selected link. Disable all links on the main QR revokes every counter. Enabling again starts with a new menu and no counters.

## Contract and persistence

Migration 013 adds owner-controlled counter_links scoped to public_menus with cascading removal. GET /v1/shops/menu returns counters with code and label. POST /v1/shops/counter-qr takes the current menu_code plus action. Create takes label, replace takes code and label, and revoke takes code. Names are trimmed, unique within the shop ignoring case and limited to 48 characters. The server generates codes. Changes are serialized per shop and audited. A conflicting replacement rolls back, retaining the old QR. Stale requests return 409.

A counter uses the normal /s/{code} flow with its own cart and attempt history. The public menu, receipts and kitchen expose a nullable counter label. Active links share shop-level rate limits, menu version, images, schedules, prices and the daily token sequence. Cached rows are keyed by scanned link and checked against the live menu. Submission locks the link and snapshots the label. Revocation blocks new orders, quotes, menu reads and photos. An already accepted attempt remains recoverable by its original link and private attempt ID.

## Verification and rollback

Run `pnpm infra` with services stopped, then `pnpm verify` and `pnpm dev`. In another terminal run `node tests/cash.mjs` and `uv run --frozen python tests/live_queue.py`.

- 48 API tests passed, including cross-shop denial, replacement conflicts, cached link revocation, menu disable and re-enable, receipt recovery and kitchen attribution.
- Chrome exercised a disposable Parcel link, cash order and revoked menu while the main link stayed valid. Cart regression passed at 320, 390 and 1280 px. Eight orders per counter across Dining and Parcel yielded 16 unique sequential tokens with stable retries. Production load remains unverified.
- Owner editor and print preview require owner verification. Local links point to loopback. Keep physical printing and phone scans pending until a reachable test origin is authorized. Verify each printed label, destination and revoked code before use.
- Before rollback, stop new orders, finish active tickets and back up the database. Revoke the new counters before switching to 6292d2d. With services offline run `pnpm infra` to restore the earlier functions. Retain snapshots and replay 013 before issuing fresh counter links.
