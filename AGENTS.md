# BillKart engineering agreement

Read docs/master-plan.md and docs/delivery.md at each phase boundary. Use the approved sequence and later owner instructions, without asking the owner to choose routine feature scope. Carry forward unfinished requirements explicitly. Keep the verification, external action and commit gates below.

BillKart serves Indian merchants and guest customers. Read this file and docs/architecture.md before changing scope.

## Approval boundaries

- Implement only the explicitly authorized phase. Phase 0 covers development foundations. No feature work or deployment is implied.
- At each phase run frozen installs, build, lint, type checks, relevant unit, integration and browser tests, secret scan and review the full diff including untracked files. Report failures, assumptions, exact startup commands and a short manual checklist.
- Stop for the owner's own run and verification. Only after explicit approval commit and push that phase separately. Verify GitHub CI. Start the next phase only when authorized. Never combine phases or silently publish. Use codex/phase-* branches after initial main bootstrap.
- Automate work within authorization. If manual action is required, stop at that step and provide numbered console steps, exact paths, expected outcome and a verification method. Never ask for private keys in chat. Obtain explicit authorization for real charges, external sends and production changes.
- For design-heavy screens recommend v0 or Mobbin when useful before implementation. Give precise prompts and export paths. Inspect exports for licensing, security, dependencies and accessibility. Do not import generated backends.

## Integration integrity

- No fake integrations, simulated provider replies, dummy authentication, fake chats, fabricated dashboard metrics or client-side success switches. Use actual services and official test environments. Document real end-to-end evidence separately for sandbox and live. If blocked, report the blocker and leave the feature unavailable.
- Use PostgreSQL for durable truth, Redis for bounded acceleration and distribution. Preserve tenant isolation across API, database, cache, worker, exports and realtime. Verify cross-tenant denial.
- Enforce roles, entitlements and current consent server-side. Minimize, mask and encrypt customer data. Audit privileged access. Keep secrets, customer records and credentials out of logs, Git, browser bundles and MCP context.
- Keep money in paise. Verify gateway events on the server, reconcile retries and use durable unique constraints. Distinguish cash, external records and verified gateway capture. No screenshots or redirects as proof.
- Version migrations, API contracts and architecture decisions. Document rollback, operational limits, failure tests and load results. Never promise capacity without evidence.
- Prefer pinned, maintained dependencies. Use least privilege for external tools and separate development, staging and production. Never expose local databases or unrestricted admin endpoints.
