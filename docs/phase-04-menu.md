# Phase 4 · Merchant menu

From D:\BillKart404 with Docker running and Phase 2 sign-in configured, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, `pnpm verify` and `pnpm dev`. Open http://127.0.0.1:3000/shops and choose Manage menu for an owned shop.

## Contract and decisions

Migration 003 adds shop-scoped category and product IDs. The composite foreign key requires the category to belong to the same shop. The API and PostgreSQL row policies restrict reads and writes to owners. Triggers log actor, shop, action, record ID and revision. Hide items to retain their IDs. A hidden category overrides individual visibility without changing stock. The owner's stock control reports inventory independently of opening hours and the shop pause.

GET /v1/shops/menu?shop_id={uuid} returns shop display name, categories and products in a single read. POST to the same URL accepts one complete record. Include kind (category or product), id (UUID), name, active (visibility) and revision (0 for create, current positive revision for edits). Products also require category_id, tamil (empty allowed), available and integer price_paise from 1 to 99999999. Success returns id and revision. Duplicate names within the same scope and stale writes return 409. Invalid category links or prices return 422. Missing identity returns 401 and non-owners receive 403. Reload after a conflict or uncertain network outcome before retrying.

The private editor reads a whole shop menu and filters locally. It uses the existing Redis authentication limiter, which shares a bucket across requests from the local web proxy. No shared cache for owner data. Large catalogues, distributed rate limiting and throughput have not been load tested. Revisit pagination and per-identity limits before public rollout. Public QR menus, orders and payments are outside this phase.

## Local evidence and checks

- Chrome with real merchant sign-in and local PostgreSQL. Created four categories and 15 bilingual test products through the form. Renamed a category, rejected zero, saved a fractional price, toggled stock, reloaded and searched in Tamil. The list fit 320 and 390 pixel viewports. Sample data is confined to the local test shop. Fresh databases start empty.
- Run `uv run --frozen pytest -q` for validation, stale revisions, duplicates, cashier denial, cross-shop isolation and database checks in rolled-back transactions.
- In two tabs edit one product, save the first and confirm the second reports a conflict. Reload and check the first edit. Toggle category visibility twice and verify individual stock remains unchanged.
- No production changes, payment tests or external customer messages.

## Rollback

Stop web and API processes. Preserve the local database volume and back up the database and key separately. Restore the Phase 3 application at 052d69e. Migration 003 is additive. Retain the tables and audit history. If retiring menu access, revoke SELECT, INSERT and all column UPDATE grants on both tables from bk_identity. Reapply 003 with the Phase 4 bootstrap to restore grants.
