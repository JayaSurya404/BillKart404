# Phase 2 development authentication

The development origin is http://127.0.0.1:3000. Use this address consistently for cookies, POST origin checks and PKCE. The hosted Supabase project handles Google and email identity. The web server holds sessions in HTTP-only cookies. FastAPI checks bearer tokens against the configured Supabase user endpoint and checks issuer, audience and confirmed email. The Google client secret belongs only in Supabase.

## Local setup

1. Run the frozen installs from the README. Run `pnpm infra` to create the development-only login role and identity schema in Docker Postgres. The script generates IDENTITY_PASSWORD once in the ignored root .env. Keep that file with the local volume. Never run this bootstrap against shared databases.
2. Copy apps/web/.env.example to apps/web/.env.local if missing. Set the project URL and publishable key from Supabase Connect. In the root .env use the same values under SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY. Restart both servers after environment changes.
3. Use the Google provider callback shown in Supabase as the Google authorized redirect. Use the local origin as the Supabase site URL and Google JavaScript origin. Allow the exact Supabase redirect http://127.0.0.1:3000/auth/callback.
4. Run `pnpm dev` and visit /login. Choose the registered Google tester. Check the account, refresh the session, sign out and revisit /account. For email, open the link in the same browser profile. Do not share login URLs or codes.
5. Authenticator enrollment changes the real development account. Only the account owner should scan the QR in private and enter a current six-digit code. Confirm the verification message. Keep the authenticator available for future sign-ins. No administrator is seeded by this flow.

## Boundaries

Local PostgreSQL stores shop roles separately from hosted identity. No business tables are provisioned in the Supabase public schema. The restricted role has read-only access through transaction-scoped RLS. The bootstrap database pool is for local health checks only. The integration test inserts two temporary shop memberships and rolls back. The admin identity endpoint requires both an explicit local administrator record and a verified second factor. The admin app at http://127.0.0.1:3001 checks the same browser session through its local /access route. It displays only an access result. A signed-out user receives 401, and a signed-in user without both checks receives 403. After a permission change reload the admin page. Every future administrative operation must enforce both checks on the server.

The loopback URLs, local HTTP cookies, verification throttle and SQL bootstrap are development settings. Before deployment configure HTTPS, production redirect allowlists and secure cookies, per-user and source-aware quotas, provider email delivery, MFA recovery, managed migrations and separate production credentials. Do not publish the Google OAuth test app as part of local setup.
