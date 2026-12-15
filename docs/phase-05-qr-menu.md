# Phase 5 · Local guest menu and printable QR

From D:\BillKart404 with Docker running and the development identity configuration in place, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, `pnpm verify` and `pnpm dev`. Use http://127.0.0.1:3000/shops. Choose Manage menu and Customer menu QR. Only enable sharing for a shop whose menu you want guests to see.

## Decisions and API

Migration 004 adds one optional, random link per shop. Owner-only POST /v1/shops/qr?shop_id={uuid} takes a boolean enabled and returns code (UUID or null). Repeated enable keeps the same link. Disable invalidates the code on subsequent reads. Re-enabling generates a different QR. Sharing events are audited. Shop profile saves and sharing changes take the same transaction lock so the limited schedule projection stays current. Private address, contact, tax and membership details stay out of guest responses.

GET /v1/public/menu/{code} returns shop display name, language, status and items. Each item includes category, name, tamil, price in integer paise and available. Both visibility flags must be true. Paused takes priority over the India-time weekly schedule. Closed and paused shops remain browsable. Guests can switch languages, with merchant-supplied category and shop names preserved. Missing translations fall back to the primary product name. No ordering or payments.

Guest page /s/{code} reads through /public-menu/{code}. The QR encodes the current local origin. A phone cannot reach the development computer via its loopback URL. Do not distribute these prints for live use. No network tunnel or deployment is included.

## Limits and local checks

- Each read checks the link and schedule in PostgreSQL. Product and category writes increment a version transactionally. Redis keys include the unique link and version. Public rows up to 256 KiB expire in 120 seconds. Browser responses bypass shared caches. Visible guest pages refresh every minute and when returning to the tab.
- The local proxy uses a 30-minute anonymous cookie. Redis limits per minute are 90 per session and peer, 1,200 per peer and 3,000 per link. The peer here is the loopback proxy, so the peer limit is shared. Return 429 when exceeded, 404 for an unknown or revoked link, and 503 on Redis failure. Configure a trusted client IP boundary and retest shared networks before deployment.
- Local smoke test against the API with three concurrent readers and 15 items returned 30 successful responses. Median 16.7 ms, p95 110.4 ms. This excludes browser rendering and external networks. Production load remains untested.
- Run `uv run --frozen pytest -q` for isolation, revocation, expiry settings, hidden entries and version changes. The local browser test used Kaveri's menu, checked Tamil search and filters, and decoded the downloaded SVG independently. Physical printing and scanning on another device remain untested.

## Manual verification and rollback

1. Open the customer menu in a private window. Check status, prices and stock. Switch languages and search for தோசை.
2. Change a test product's stock in the owner view, refresh the guest page and restore the stock. Check that hidden products disappear.
3. Download SVG and preview Print. Disabling a link invalidates existing copies, so use a disposable test link for a revocation check.

For rollback disable sharing first, stop the local processes, preserve the database and encryption key, and restore Phase 4 at 47f06cc. Leave the additive migration in place. Before sharing again after any Phase 4 profile edits, enable links anew to regenerate the current schedule.
