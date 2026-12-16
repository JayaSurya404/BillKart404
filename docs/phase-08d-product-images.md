# Phase 08d · Product images

## Storage and access

Migration 011 stores one optional WebP thumbnail per product or variant in PostgreSQL. A separate image UUID changes on replacement. Existing row policies, audit events, revision checks and public menu version bumps apply to every change. No original file, filename or EXIF data is retained. Each variant has its own photo. The editor opens from a saved row in Manage menu.

- Owner GET /v1/shops/photo takes shop_id and image_id. POST /v1/shops/photo takes shop_id, product_id and revision with a raw static JPEG, PNG or WebP body. Send remove=true with no file to clear a photo. Success returns revision and nullable image_id. Stale writes return 409. Oversize, unsupported and invalid files return 413, 415 and 422 respectively.
- Owner and public menu records expose image_id. Menu JSON and Redis v5 entries contain no image bytes. GET /v1/public/menu/{code}/photo/{image_id} checks the live link, tenant, category, product and parent before returning WebP. Hidden, replaced, removed and revoked images return 404. Responses use private no-store. Revocation cannot erase an image already seen or saved.
- Inputs are limited to 5 MiB and 16 million pixels. Thumbnails fit within 480 × 480 pixels and 128 KiB. At most two conversions run per API process. Redis limits changes to 30 per shop per minute and guest reads to 300 per visitor and 12,000 per menu per minute. These are configured ceilings. Each photo read still requires a database lookup. Measure storage, backup volume and sustained traffic before expanding capacity.

## Local evidence and owner checklist

Run `pnpm infra` with the application stopped. Run `pnpm verify` then `pnpm dev`. In a second terminal run `node tests/cash.mjs` and `uv run --frozen python tests/live_queue.py`.

- API checks cover normalization, metadata removal, invalid input, stale replacement, removal, cache invalidation, tenant isolation, hidden categories and revoked codes. Anonymous owner reads and uploads returned 401.
- Chrome decoded a 480 px thumbnail in a disposable shop at 320 px. Sixteen concurrent reads succeeded and the same URL returned 404 after link revocation. Cash, queue and cart regressions passed. These checks establish local behavior only.
- Signed-in owner verification pending. Use an authorized photo in Manage menu, preview and save it, refresh the guest menu, replace it, then remove it and confirm the product remains orderable. No shop photos were supplied or seeded.

## Rollback

Back up the database and stop the services. Return to 6f01cee and run `pnpm infra` to restore the previous menu projection. Revoke EXECUTE on identity.menu_photo(uuid,uuid) and UPDATE(image_id,thumbnail) on identity.products from bk_identity while rolled back. Preserve the columns and existing thumbnails. Replay 011 before re-enabling the editor.
