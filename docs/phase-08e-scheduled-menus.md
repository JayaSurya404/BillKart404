# Phase 08e · Scheduled menus

## Decision and v1 contract

A weekly schedule belongs to a category. Products, variants, extras and photos follow it. No periods means no category time restriction. Existing shops retain their prior visibility. Hidden categories stay hidden, and stock, shop opening hours and pauses still control ordering.

Migration 012 adds schedule to the category record for owner GET and POST /v1/shops/menu. Send up to 14 windows. Each contains distinct integer days (Monday 0 through Sunday 6), opens and closes in 24-hour HH:MM India time. The opening minute is included and the closing minute excluded. Equal times are rejected. Overnight service belongs to the day it starts. A match in any window suffices. Send [] to clear. A legacy edit missing schedule on a scheduled category returns 409. Owner RLS, revisions, audits and cache version bumps apply.

PostgreSQL checks the same rule for menu rows, photos, quotes and new cash submissions. Previously accepted attempts return their existing snapshots. Redis v6 keys include the QR code, menu version and database minute. Old keys expire within 120 seconds. A guest page can display old information until its next refresh (normally 60 seconds). Quotes and new orders always check current availability.

## Verification and limits

With services stopped run `pnpm infra`, then `pnpm verify` and `pnpm dev`. In a second terminal run `node tests/cash.mjs` and `uv run --frozen python tests/live_queue.py`.

- 48 API tests passed including invalid windows, Sunday overnight and Monday split service, revisions, visibility, photos, rejected stale carts and replay of accepted orders.
- Chrome tests on a disposable shop hid a category and blocked direct photo access, then restored it during service. Cash and guest cart checks passed, including 320, 390 and 1280 px cart layouts. The local queue test processed 16 scheduled orders across eight connections with stable retries. Production capacity and physical device behavior remain unverified.
- Owner check pending. Select a category in Manage menu, choose Edit category & schedule and add a time outside current hours. Refresh the guest page. Include the current time and verify the category returns. Remove all periods and save to restore the original setting.

## Rollback

Back up the database and hide scheduled categories before reverting. Stop services, return to 76363f2 and run `pnpm infra` to restore previous menu, photo and order functions. Earlier versions ignore schedules. Preserve the schedule column and replay migration 012 before relisting restricted categories.
