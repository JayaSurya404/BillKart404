# Phase 16 infrastructure and deployment

## Scope and evidence

This is a deployment baseline for review. No cloud account was provisioned, no budget was approved, and no customer traffic was switched. The API container and Terraform configuration are separate from the Vercel applications. The application deployment workflow only updates an existing API service. Do not enable it before environment isolation, release approval and an initial healthy deployment.

Run from the repo root with Docker Desktop, OpenSSL, Terraform 1.14.3, pnpm and uv.

```powershell
pnpm install --frozen-lockfile
uv sync --locked
pnpm infra
pnpm verify
terraform -chdir=infra/aws init -backend=false -lockfile=readonly
terraform -chdir=infra/aws fmt -check
terraform -chdir=infra/aws validate
docker build -f infra/api.Dockerfile -t billkart-phase16:local .
uv run --frozen python tests/infrastructure.py
pnpm dev
```

With the stack running, check the API on 127.0.0.1 port 8000 at /health/live and /health/ready. The latter requires the application schema, both restricted PostgreSQL roles and Redis. Run node tests/pwa.mjs, node tests/operations.mjs, node tests/cash.mjs and uv run --frozen python tests/live_queue.py. Use only a disposable local stack.

Local checks exercised a non-root, read-only image with an ephemeral TLS certificate, a WSS upgrade and denial of an invalid ticket. An initial handshake timed out. Subsequent runs passed. A deliberately unreachable Redis port returned 503. Recreating the same image with the previous configuration restored readiness. The backup drill copied schema into an isolated database, added one synthetic record, restored a custom-format dump to a second database and checked restricted visibility. No merchant records were exported. Neither drill establishes a cloud recovery objective.

## Provisioning gates

1. Obtain explicit approval for the domain, separate staging and production AWS accounts with MFA, Mumbai costs and Cloudflare DNS. Model ALB, NAT, Fargate, database, Redis, logs, storage and traffic costs before applying anything. The production defaults provision two tasks, two NAT gateways, Multi-AZ RDS and two cache nodes. Staging uses a single task, NAT and cache node. No capacity claim.
2. Use a separate versioned, encrypted, public-access-blocked S3 state bucket and KMS access boundary per account. Use an isolated Terraform working directory per environment. Supply an ignored backend file with bucket, key, region, allowed_account_ids and kms_key_id. The state backend uses S3 lock files. Keep plans and state outside Git. Never reuse a staging backend in production.
3. In each environment supply environment, account_id, peer_account_id, web_origin, certificate_arn, redis_user_group and redis_username in an ignored tfvars file. Use ap-south-1 and a validated ACM certificate for the API name. Pre-create separate Redis ACL groups with the default user disabled and a dedicated named user. Include the commands needed for the application cache, transactions, throttling and pub/sub. Verify permissions in staging. No plaintext passwords belong in Terraform.
4. After authorization review the Terraform plan with image_digest unset and enable_deploy_role false. The first infrastructure apply prepares the encrypted private data plane, HTTPS load balancer, immutable ECR, alarm topic and empty Secrets Manager container. No ECS task starts until a digest is provided. DNS must resolve the approved API name to api_dns. Use strict origin TLS and preserve WebSocket upgrades. Subscribe the approved on-call destination to notification_topic, confirm it, and authorize a test alert.
5. Use separate Supabase Auth projects. Populate the runtime_secret JSON keys IDENTITY_PASSWORD, GATEWAY_PASSWORD, REDIS_PASSWORD, SHOP_KEY (64 hex characters), SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY with independently generated values per environment. Keep a protected backup of the encryption key. RDS manages the bootstrap password separately. Never grant it to ECS. Rotation requires coordinated database and service updates. Payment integrations and advertising remain unavailable by default.
6. Before the first service, provision a restricted, temporary migration runner in the private network with reviewed access to PostgreSQL only. Use TLS verify-full and the trusted RDS certificate bundle. Validate the database migrations listed in scripts/identity.mjs against a disposable RDS instance with the migration role. Use protected psql inputs for runtime_password and gateway_password. The local Compose bootstrap is not a cloud migration runner. Review role creation permissions and exclude development plan data before launch. Do not expose database ports for migrations. Verify tenant denial and remove temporary access.
7. Seed each repository with a reviewed image digest, set image_digest and review the second plan. Verify the service reaches steady state and that the real HTTPS, WSS and Supabase login paths work. Set NEXT_PUBLIC_WEB_ORIGIN and NEXT_PUBLIC_API_ORIGIN without trailing slashes, NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY separately in each Vercel project. WEB_ORIGIN in ECS must match. Host admin routes on the same browser origin as the web session or implement a separate reviewed login before opening a different admin domain. Never share cookies across unrelated hosts.

## Release checks

The release workflow requires successful push CI on main for the exact SHA. Both workflows pin Node 24 actions by commit. When updating, verify the release tag, action manifest and supported inputs, then run both workflow checks again. The branch CI run passed. Protected cloud rollout still needs staging verification.

Before registering a candidate, after switching and after a rollback, check ECS stability and the expected revision. Then run the same probe against the environment's HTTPS API origin and the web origin from its task definition. It requires a valid certificate, live status, uncached readiness with PostgreSQL and Redis healthy, and a WSS upgrade followed by a policy close (1008) for a fresh unknown ticket. A timeout, redirect, unexpected data or other close fails the check. Investigate a failed baseline before retrying. The probe does not verify a signed-in user's queue or all individual replicas.

Two local Docker runs passed. Each rejected a wrong origin with HTTP 403, blocked the Redis failure with HTTP 503 and passed again after recreating the healthy configuration. The synthetic restore and verification took 3.76 and 3.81 seconds excluding dump time. The earlier intermittent CI handshake timeout did not reproduce locally. Its cause remains unconfirmed. Browser checks covered PWA recovery, platform access and cash checkout. Local queue tests covered reconnects, Redis recovery and 16 unique sequential tokens. Managed recovery and the actual ECS rollback still need staging evidence.

## Local restart

Run Docker Desktop. From `D:\BillKart404\.codex\campaigns` run the following in PowerShell.

```powershell
docker compose up -d --wait postgres redis
pnpm build
```

Start each line in a separate PowerShell terminal in the same directory.

```powershell
$env:LOCAL_SPONSORS='false';$env:WA_SEND_ENABLED='false';$env:WA_OFFER_VERIFICATION='false';uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
pnpm --dir apps/web exec next start -H 127.0.0.1 -p 3000
pnpm --dir apps/admin exec next start -H 127.0.0.1 -p 3001
```

Open http://127.0.0.1:8000/health/ready and check both values are true. Open http://127.0.0.1:3000/shops and http://127.0.0.1:3001 and check the dashboard or sign-in screen. For the isolated failure drill use the Docker build and infrastructure test commands above. Expect healthy, rejected and healthy in order.

## Promotion and recovery

Configure protected main-only GitHub environments named staging and production, separate required reviewers, no self-approval and no bypass. Register the GitHub OIDC provider in each account before enabling enable_deploy_role. Set AWS_ACCOUNT_ID, API_ORIGIN and DEPLOY_ROLE_ARN via environment variables in GitHub settings. Role trust is scoped to this repository and environment. Production may read the staging image repository for promotion. Neither deployment identity needs database credentials or Terraform access.

After a successful main push run, use the manual Approved API rollout workflow. A staging-only run is the default. Production requires the promotion input and protected production review after staging. The workflow checks the AWS account, pins the ECR digest, preserves task configuration and checks the expected task revision and HTTPS readiness. Terraform ignores the running task revision after bootstrap. Roll out infrastructure-related task definition changes separately after review. Never unset image_digest on an active service.

The ECS circuit breaker can revert a failed deployment. The workflow also requests the prior revision on a failed readiness check if the candidate is still current. If interrupted, inspect ECS deployment events and current revision first. Restore the last known-good revision through an approved update-service action, wait for services-stable, compare the revision and check readiness, login and queue refresh. Keep prior digests and secret versions available. Use backward-compatible database changes. Never automatically reverse payment data or overwrite a live database.

RDS retains automated backups for 7 days in staging and 30 in production. Test point-in-time restore into a new isolated instance, validate schema, row counts, encryption keys, permissions, receipts and journal reconciliation with outbound integrations disabled. Record actual restore duration and recovery point, verify the rollback endpoint, and obtain explicit approval before cutover. Redis is disposable. Monitor unhealthy targets, target 5xx, free database space and Redis evictions. Staging alert delivery, restore, failover and production readiness remain open.

## WebSocket checks

The first attempts for [Phase 9](https://github.com/JayaSurya404/BillKart404/actions/runs/50993340862/attempts/1) and [Phase 13](https://github.com/JayaSurya404/BillKart404/actions/runs/51303726528/attempts/1) timed out waiting for the synchronous client to receive an opening handshake. The current release probe already uses the asynchronous client. The underlying reason for those two failures is unconfirmed.

The release probe keeps the 25-second opening deadline. Sending the unknown ticket and receiving the required 1008 close now share five seconds. Timings separate opening from ticket denial and close. Timeout messages identify the stage without printing the ticket. A failed attempt still stops verification.

The local and CI drill withholds an upgrade response after a real TLS connection. It requires the opening timeout and a single request. Only this negative check uses a one-second opening deadline. The actual API container must pass five independent HTTPS and WSS checks before the Redis outage and five after rollback. Check for HTTP 403 on the wrong origin and HTTP 503 on broken readiness.

From the worktree with the existing local environment and Docker Desktop running, use PowerShell.

```powershell
docker compose up -d --wait postgres redis
docker build -f infra/api.Dockerfile -t billkart-phase16:local .
$env:WEBSOCKETS_MAX_REDIRECTS='1'
uv run --frozen python tests/infrastructure.py
uv run --frozen pyright infra/probe.py tests/infrastructure.py
```

Three local runs passed all 30 normal handshakes (9.2 to 17.5 ms), the stalled connections and all three rollback checks. These are loopback timings. Staging load balancer and managed recovery checks remain open. To roll back this change, restore the probe and infrastructure test together from 0f40c26 and repeat the drill. No schema or service change is required.
