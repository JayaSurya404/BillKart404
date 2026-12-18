# Phase 3 local shop onboarding

Use the setup in phase-02-auth.md. From the project root run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra` and `pnpm dev`. Open http://127.0.0.1:3000/shops in the same browser profile as sign-in.

The shop ID is stable across retries of a new form. Server-side identity comes from Supabase. A transactional PostgreSQL function creates the owner membership with the shop. Updates require current ownership and revision. A conflict requires a reload. The local database keeps the display name and role visible to members. Only owners can read the encrypted settings. Preserve the ignored root .env SHOP_KEY with secure backups. Lost keys make profiles unreadable. This local setup does not provide managed key rotation.

Each shop has one daily opening interval on selected opening days, interpreted in India time. An earlier closing time crosses midnight. Status is evaluated on load and save. Reset time and menu language are preferences for later phases. GSTIN format checks do not establish tax status. Payment verification starts at not_started. No KYC, live orders or settlements happen here.

Invite codes are valid once for 24 hours. Share privately with the intended address. A separate authenticated account with that verified email accepts the code. Existing roles cannot be overwritten by an invite. No messages are sent automatically. See [staff access removal](staff-access.md) for owner controls and verification. Production delivery remains open.

## Local checks

1. Save an authorized shop and reload. Check the name, address, business hours and billing settings.
2. Update the same shop in two tabs. After the first save the second should show a conflict.
3. Use two authorized test identities for invitation acceptance. Confirm the invited staff member sees the shop name and role only.
4. Run `uv run --frozen pytest -q` for the isolated PostgreSQL, authorization, encryption and weekly schedule tests.

## Rollback

Stop the local app processes first. Back up the local database and its encryption key separately. Revert the application to the approved Phase 2 revision without removing the database volume. Keep migration 002 data intact. Do not rerun the older blanket table grant. Revoke execute on the three new functions from bk_identity if retiring this version. The local development database remains independent of the hosted Supabase identity service.
