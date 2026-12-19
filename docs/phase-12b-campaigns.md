# Phase 12B promotional campaigns

Local work only. No outbound transport, credit spending or provider metrics. This worktree has an isolated database. The local Madurai Malli Tiffin House mock profile belongs to the existing tester. No administrator roles were copied.

## Contract and limits

Migration 027 adds private campaign tables. POST /v1/shops/campaigns?shop_id=UUID accepts owner actions list, request, reserve and stop. POST /v1/shops/campaign-review accepts MFA administrator actions list, approve, reject, stop, halt and resume. A creator cannot review their own request. Use action and offset (25 per page), plus id for individual operations. Request also requires template (lowercase letters, digits and underscores), scheduled (timestamp with offset) and cap (1–1000). Reuse the request UUID on network retries. A changed payload with that UUID conflicts. Access failures return 401 or 403, state conflicts 409 and invalid inputs 422.

Provisional local rules allow 30 days ahead, 09:00 to before 20:00 IST and seven days between promotions per shop profile. Page counts describe internal requests only. A CRM offers checkbox alone never qualifies. The database matches verified consent to the current revision. Profile changes remove audience links. Owner refresh recalculates holds and expires stale schedules. Per-shop locking serializes reservations. Global stop releases holds and resume never revives stopped campaigns.

Pricing stays unset. No runtime grant allows adding marketing templates or verified destinations. Before enabling dispatch, implement verified consent capture, confirm sender and multi-merchant eligibility, approve templates and pricing, revalidate all gates at send time, deduplicate sends and reconcile signed delivery events to usage. Each external test needs an explicitly opted-in recipient and owner authorization. No capacity or live delivery claim.

## Local verification

Run pnpm infra, then pnpm verify and pnpm dev. Run node tests/campaigns.mjs with Chrome available. Pipe tests/campaigns.sql into docker compose exec -T postgres psql -X -U billkart -d billkart. Fixtures roll back. In a disposable database two simultaneous requests for 15 credits each with a grant of 20 produced one hold for 15.

The SQL regression checks a filter coffee request, rejection of insufficient assurance, independent approval, owner stop and refusal to reopen. The reviewer fixture rolls back. This verifies database authorization only. Signed-in browser review with a separate MFA administrator remains outstanding. The persistent mock shop has a separate owner-stopped request.

Sign in, select or create a local test shop and open WhatsApp campaigns. Request a template tomorrow at 10 am IST. Refresh and stop it. Check that 8 pm is refused. A separate MFA administrator is needed for independent review.

For rollback, halt requests, remove campaign routes and navigation, then revert to the prior build. Remove the marketing_withdraw trigger from identity.customers before retiring its function. Retain restricted records and audit history pending a reviewed cleanup.
