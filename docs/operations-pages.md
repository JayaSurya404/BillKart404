# Kitchen and billing pagination

The audit follow-up starts at b878e63. It ports the pagination work onto the current application. The older 025 and 026 drafts are not prerequisites. Keep migration 034 and its prior-credit checks. The sandbox payment rules, customer privacy, audio controls, WebSocket origin and current role checks still apply.

## Deployment and rollback

Apply 042_operations_pages.sql after 041 with ON_ERROR_STOP before the API and web builds. It adds three indexes and one restricted function. Allow for index build time and table locks on a populated database. The API readiness check requires execute permission on the new function. Coordinate the web and API rollout and reload existing tabs. An older page cannot represent all the new result windows. To roll back, restore both prior builds together and leave the extra function and indexes in place until all new callers are gone. The three-argument database function remains unchanged for older callers.

## Read contracts

- GET /v1/shops/kitchen accepts paid, preparing and ready page numbers from 0 to 999999. The paged API reads at most 20 tickets per stage. The lanes object contains page and total for each stage. The header sums all three totals. Counts, visible tickets and the queue cursor come from one statement. Within each stage, receipt time and reference determine order. A stale page clamps to the last available page. POST changes one ticket by reference and stage. The client reloads its selected pages after writes, socket refreshes and polling. New payments use the global paid counter.
- POST /v1/shops/billing with action view accepts pages for items, docs, turns and drawer, plus query up to 120 characters. Page indexes are zero-based. Each list returns at most 40 rows. Search checks name, SKU and barcode across the catalogue. Exact codes sort first to handle keyboard scanners and preserve leading zeroes. Enter adds a unique, available code in New bill. Search alone never adds a line. A stale catalogue page resets to the first page. Other page indexes clamp to their last page.
- The cart retains product labels across pages. Only IDs and quantities are submitted for repricing. Drawer revision, latest count, active service status, gross, credits, tax and net collections cover their full respective scope. Printed daily summaries include the visible entries and label partial lists. Individual invoices and credit notes still open by number.
- Page offsets can shift during concurrent activity. Refresh to check recent changes. Deep offsets, substring searches, day totals and queue counts still cost more at scale. These local checks do not establish a production user limit.

## Reproduce locally

Use PowerShell in D:\BillKart404\.codex\campaigns with Docker Desktop running. For a new isolated installation use pnpm infra after the frozen installs. For an existing development database at 041 run the migration below.

```powershell
pnpm install --frozen-lockfile
uv sync --locked
docker compose up -d --wait postgres redis
Get-Content -Raw database/migrations/042_operations_pages.sql | docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U billkart -d billkart
Get-Content -Raw tests/operations_pages.sql | docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U billkart -d billkart
pnpm verify
```

Use the [three local startup commands](phase-16-infrastructure.md#local-restart) in separate terminals. Run the following in a fourth terminal.

```powershell
node tests/operations_pages.mjs
node tests/kitchen.mjs
uv run --frozen python tests/live_queue.py
pnpm --dir apps/web exec tsc app/billing/paper.tsx app/billing/scanner.ts --jsx react-jsx --module commonjs --target es2022 --skipLibCheck --outDir node_modules/.cache/billkart-print
node tests/billing_print.mjs
```

The local rollback drill used 1,042 tickets and 50 sequential SQL reads. Observed median 8.47 ms and p95 9.64 ms exclude network and browser time. The register test creates 43 catalogue items, 42 open service turns, more than 40 documents and 47 drawer entries. Both fixtures roll back.

For signed-in acceptance use a disposable shop with enough rows. On Kitchen change one lane page and refresh. Check the other lanes and total, then move a ticket. On Billing add items from different pages, preview the sale and verify the quotation without recording a payment. Compare totals and the drawer balance on both daily closing pages. Check that an active service turn still blocks calling a second turn from a different page.
