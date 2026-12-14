# BillKart

Phase 0 is a local development foundation. Web and admin render diagnostic pages. The API checks real PostgreSQL and Redis. No authentication, customer data, checkout, caching policy, rate limits or payment providers are active.

## Run locally

Install Node 24, pnpm 11.9.0, uv, Python 3.13 and Docker with Compose. Start Docker Desktop in Linux container mode. In PowerShell use the repository root.

```powershell
Set-Location D:\BillKart404
pnpm install --frozen-lockfile
uv sync --locked
pnpm infra
pnpm verify
pnpm dev
```

On subsequent runs use `pnpm infra` and `pnpm dev`. Stop dev with Ctrl+C before building. Run `docker compose down` to stop local dependencies and retain the PostgreSQL volume. Keep the generated .env safe. Its credentials initialize the database on first use. Changing the file alone does not rotate the existing database password.

## Manual verification

1. Check http://127.0.0.1:3000 and http://127.0.0.1:3001 show distinct web and admin foundation pages.
2. Open http://127.0.0.1:8000/docs to inspect both health routes.
3. Open http://127.0.0.1:8000/health/live and expect alive. Open http://127.0.0.1:8000/health/ready and expect both values true.
4. Optional local failure check in another terminal from this folder. Run `docker compose stop redis`. Refresh readiness and expect HTTP 503 with redis false while liveness remains healthy. Run `docker compose up -d --wait redis` and refresh readiness to confirm recovery.
5. Stop dev, run `pnpm verify` and review lint, type checks, integration tests and builds. GitHub Actions will run only after an approved push.

See [engineering rules](AGENTS.md) and [architecture decisions](docs/architecture.md). Never publish local credentials or expose these development services to the internet.
