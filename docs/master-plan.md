# BillKart approved roadmap

Recovered from the original planning conversation. These are planned milestones. See phase documents and the delivery register for actual coverage. Later owner instructions include cash, staff-assisted and external payment paths. Never infer a payment or deployment approval from the roadmap.

## Phase 0 — Repository and engineering foundation

### Codex builds

- `AGENTS.md`.
- Monorepo structure.
- Turborepo and pnpm configuration.
- Python workspace.
- Docker Compose.
- Real PostgreSQL and Redis.
- Environment validation.
- Dependency lockfiles.
- Development startup commands.
- Formatting and linting.
- GitHub Actions configuration.
- Secret scanning.
- Health checks.
- Initial architecture documentation.

### Your manual steps

1. Decide whether to make GitHub private.
2. If approved, change repository visibility under GitHub repository settings.
3. Complete any required Docker Desktop or GitHub authorization prompts.
4. Confirm the preferred development setup.

### Verification before commit

- [ ] Clean dependency installation.
- [ ] Web and API builds pass.
- [ ] PostgreSQL connection verified.
- [ ] Redis connection verified.
- [ ] Docker services restart cleanly.
- [ ] API health endpoint works.
- [ ] Linting and type checks pass.
- [ ] Secret scan passes.
- [ ] You approve the foundation.

After approval, establish the initial GitHub commit and verify remote CI.

---

## Phase 1 — Brand, design system and landing page

### Codex builds

- BillKart visual foundation.
- Typography and colors.
- Shared components.
- Responsive landing page.
- Hero section.
- Feature explanations.
- Pricing presentation.
- FAQ.
- Loading screen.
- Error pages.
- Privacy and terms drafts.
- English and Tamil localization foundation.

### Your manual steps

1. Review the proposed brand direction.
2. Select the preferred logo and visual concept.
3. If external design generation is selected, use the supplied v0 prompt or Figma workflow.
4. Place any requested exports in `design-imports\v0\`.

### Verification

- [ ] Mobile, tablet and desktop layouts.
- [ ] Keyboard accessibility.
- [ ] Reduced-motion behavior.
- [ ] No misleading testimonials or fabricated sales figures.
- [ ] Landing page performance passes the agreed budget.
- [ ] You approve the visual direction.

---

## Phase 2 — Authentication and tenant foundations

### Codex builds

- Supabase integration.
- Real Google OAuth.
- Email sign-in.
- Phone authentication when SMS setup is available.
- Secure session management.
- Merchant accounts.
- Admin MFA.
- Role-based permissions.
- Shop membership schema.
- RLS policies.
- Database migrations.

### Your manual steps

1. Create a development Supabase project in Mumbai.
2. Create a Google Cloud project.
3. Configure OAuth consent and authorized redirects.
4. Configure Supabase authentication providers.
5. Supply credentials through the designated local environment files.

Planned paths:

- `apps\web\.env.local`
- `apps\api\.env`
- `apps\admin\.env.local`

Private keys must remain in server-side configuration.

### Verification

- [ ] Real Google sign-in and sign-out.
- [ ] Email authentication works.
- [ ] Unauthorized access is denied.
- [ ] Admin MFA works.
- [ ] Sessions expire and refresh correctly.
- [ ] Two separate shops cannot access each other's records.

---

## Phase 3 — Merchant onboarding and business configuration

### Codex builds

- Shop profile.
- Category selection.
- Location.
- Business hours.
- Business-day reset.
- Multi-language settings.
- Operating modes.
- Staff invitations.
- Tax configuration.
- Merchant verification status.

### Your manual steps

1. Supply details for your own authorized test shops.
2. Confirm preferred Tamil terminology.
3. Begin payment-provider business onboarding.
4. Begin evaluating approved settlement models with the provider and accountant.

### Verification

- [ ] Merchant onboarding can be completed.
- [ ] Profile changes persist after restart.
- [ ] Operating modes configure correctly.
- [ ] Shop opening and closing rules work.
- [ ] Staff restrictions work.
- [ ] Merchant information remains isolated.

---

## Phase 4 — Products, modifiers and QR generation

### Codex builds

- Categories.
- Products.
- Product variants.
- Modifiers.
- Weight units.
- Product images.
- Availability rules.
- Scheduled menus.
- Printable QR generation.
- Counter QR management.
- QR revocation.

### Your manual steps

1. Enter actual authorized test products and prices through the dashboard.
2. Supply product images where available.
3. Print a physical QR.
4. Scan it using real mobile devices.

### Verification

- [ ] Physical QR opens the correct shop.
- [ ] Edited products appear after cache invalidation.
- [ ] Sold-out products cannot be ordered.
- [ ] Tamil names render correctly.
- [ ] Prices and units remain accurate.
- [ ] Revoked QR codes stop routing to active checkout.

---

## Phase 5 — Customer menu, cart and offers

### Codex builds

- Mobile-first ordering.
- Product customization.
- Cart.
- Quantity handling.
- Server-side quotation.
- Parcel charges.
- Offer engine.
- Optional customer information.
- Consent recording.
- Guest checkout.
- Secure pending-order recovery.

Payment remains unavailable until the genuine integration is complete.

### Your manual steps

1. Approve the mobile ordering experience.
2. Confirm discount rules and merchant-funded offer limits.
3. Test on Android and iPhone where available.
4. Review Tamil and English consent text.

### Verification

- [ ] Guest orders can reach a valid pending state.
- [ ] No fake paid success screen exists.
- [ ] Server recalculates totals.
- [ ] Invalid product combinations are rejected.
- [ ] Offer limits are enforced.
- [ ] Cart survives temporary connectivity loss.
- [ ] Mobile interaction meets performance targets.

---

## Phase 6 — Order lifecycle and token engine

### Codex builds

- Order state machine.
- Token allocation.
- Business-day sequences.
- Queue management.
- Counter-assisted orders.
- Clearly identified cash billing.
- Item snapshots.
- Cancellation rules.
- Stock reservation.

### Your manual steps

1. Confirm token reset preferences.
2. Test real counter order entry.
3. Verify the desired kitchen workflow.

### Verification

- [ ] Concurrent orders cannot receive duplicate tokens.
- [ ] Midnight and configurable reset behavior works.
- [ ] Cancelled token history is preserved.
- [ ] Cash orders remain distinguishable.
- [ ] Pending UPI orders cannot generate paid tokens.
- [ ] Data persists after service restart.

---

## Phase 7A — Real UPI gateway integration

### Codex builds

- Razorpay test integration.
- Gateway order creation.
- Real hosted checkout.
- Payment signatures.
- Signed webhook processing.
- Persistent idempotency.
- Payment verification.
- Status reconciliation.
- Verified token issuance.
- Secure payment receipts.

### Your manual steps

1. Complete Razorpay merchant registration and required documentation.
2. Obtain official test credentials.
3. Configure the approved HTTPS webhook endpoint.
4. Enter secrets in `apps\api\.env`.
5. Complete authorized gateway test transactions.

### Verification

- [ ] Real test-mode gateway order created.
- [ ] Provider checkout opens.
- [ ] Successful test payment verified.
- [ ] Failed and cancelled payments handled.
- [ ] Invalid webhook signatures rejected.
- [ ] Duplicate event handling verified.
- [ ] Exactly one token per eligible paid order.
- [ ] Payment recovery works after closing the browser.

---

## Phase 7B — Settlement, refunds and reconciliation

### Codex builds

- Linked-account integration if approved.
- Settlement records.
- Financial journal.
- Merchant payout reporting.
- Full and partial refunds.
- Transfer reversal handling.
- Reconciliation dashboard.
- Discrepancy alerts.

### Your manual steps

1. Complete the selected provider settlement arrangement.
2. Complete required merchant bank and KYC verification.
3. Confirm fee allocation.
4. Obtain GST and settlement-model advice.
5. Approve any controlled live-money tests separately.

### Verification

- [ ] Provider and internal amounts reconcile.
- [ ] Refunds cannot exceed captured payments.
- [ ] Duplicate refund requests are controlled.
- [ ] Settlement exceptions are visible.
- [ ] Financial records remain consistent during retries.
- [ ] Approved live settlement is independently verified before public launch.

---

## Phase 8 — Realtime orders and kitchen display

### Codex builds

- WebSocket authentication.
- Redis distribution.
- Live merchant orders.
- Kitchen display.
- Paid-order alerts.
- Ready and collected states.
- Reconnect and catch-up.
- Polling fallback.
- Live customer order status.

### Your manual steps

1. Open merchant and customer experiences on separate devices.
2. Enable merchant sound notifications.
3. Place authorized orders.
4. Disconnect and reconnect Wi-Fi during testing.

### Verification

- [ ] Merchant receives verified orders.
- [ ] Customer sees current status.
- [ ] Missed orders recover after reconnect.
- [ ] Concurrent devices synchronize.
- [ ] Kitchen cannot access customer PII.
- [ ] Redis interruption does not lose committed orders.

---

## Phase 9 — Retail, service and professional billing

### Codex builds

- Custom-weight billing.
- Stock adjustments.
- SKU and barcode foundation.
- Service queues.
- GST documents.
- Bills of supply.
- Credit-note handling.
- Printable invoice templates.
- Daily closing reports.

### Your manual steps

1. Review sample business workflows with merchants.
2. Obtain accountant approval for relevant invoice formats.
3. Test downloaded and printed documents.

### Verification

- [ ] Weight calculations are exact.
- [ ] Tax rounding is consistent.
- [ ] Historical invoices remain unchanged.
- [ ] Financial-year numbering works.
- [ ] Service queues handle skipped turns.
- [ ] Daily totals reconcile with transactions.

---

## Phase 10 — Customer CRM and privacy controls

### Codex builds

- Shop-specific customer records.
- Authorized repeat visit history.
- Phone normalization.
- Protected phone storage.
- Consent history.
- Customer segmentation.
- Masked customer profiles.
- Privacy request management.
- Restricted exports.
- Retention jobs.

### Your manual steps

1. Review the retention policy.
2. Confirm customer-support and grievance contact information.
3. Arrange professional review of the privacy notice and consent wording.
4. Confirm which staff roles may view customer data.

### Verification

- [ ] Merchant cannot access another shop's customers.
- [ ] Unverified numbers cannot establish historical identity.
- [ ] Marketing opt-out is respected.
- [ ] Restricted API responses exclude protected information.
- [ ] Privacy requests are traceable.
- [ ] Sensitive data is absent from ordinary logs.

---

## Phase 11 — Subscription and entitlement engine

### Codex builds

- Admin-configurable plans.
- Pricing.
- Entitlements.
- Trials.
- Subscription activation.
- Renewal.
- Grace period.
- Cancellation.
- Credit system.
- Server-side premium feature controls.
- Real subscription billing integration.

### Your manual steps

1. Approve launch plans and pricing.
2. Confirm trial durations.
3. Activate the approved provider subscription product.
4. Complete genuine provider subscription tests.
5. Confirm business billing details.

### Verification

- [ ] Starter accounts cannot access premium PII.
- [ ] Active plans unlock authorized features.
- [ ] Expired plans lose premium access.
- [ ] Webhook retries cannot duplicate credits.
- [ ] Billing events reconcile.
- [ ] Merchants retain appropriate operational and financial access.

---

## Phase 12A — WhatsApp transactional messaging

### Codex builds

- Official Meta Cloud API client.
- Sender configuration.
- Template management.
- Webhook verification.
- Paid receipt delivery.
- Order-ready notifications.
- Delivery receipts.
- Retry handling.
- Opt-out processing.

### Your manual steps

1. Create or select a Meta Business Portfolio.
2. Configure the Meta developer application.
3. Set up the approved WhatsApp Business Account.
4. Connect the sender phone number.
5. Submit transactional templates.
6. Configure webhook verification.
7. Enter tokens in the server-side secret configuration.
8. Receive real test messages on an authorized number.

### Verification

- [x] A real WhatsApp message is received.
- [x] Provider message IDs are stored.
- [x] Delivery statuses are recorded.
- [x] Duplicate events do not cause repeated receipts.
- [x] Opt-outs work.
- [x] Messaging failure does not block payment confirmation.

Verified with the [Meta test account and local test shop](phase-12a-whatsapp.md#verification-evidence). Production sending remains disabled.

---

## Phase 12B — WhatsApp promotional campaigns

### Codex builds

- Merchant campaign requests.
- Audience eligibility.
- Admin approval.
- Scheduling.
- Credit reservation.
- Template-based delivery.
- Quiet hours.
- Frequency controls.
- Campaign analytics.
- Emergency stop.

### Your manual steps

1. Obtain approval for appropriate marketing templates.
2. Confirm Meta sender and multi-merchant eligibility.
3. Approve campaign credit pricing.
4. Test with explicitly opted-in recipients.
5. Authorize each external test send.

### Verification

- [ ] Unapproved campaigns cannot run.
- [ ] Non-consenting customers are excluded.
- [ ] Opt-outs after scheduling are honored.
- [ ] Subscription expiry is rechecked.
- [ ] Concurrent campaigns cannot overspend credits.
- [ ] Delivery events reconcile with campaign usage.

---

## Phase 13 — Super Admin and advanced reporting

### Codex builds

- Platform dashboard.
- Shop approval and suspension.
- Merchant search.
- Subscription management.
- Customer access auditing.
- Financial exception management.
- Campaign approvals.
- Merchant support tools.
- Platform health monitoring.
- Export permissions.

### Your manual steps

1. Configure your protected admin identity.
2. Complete MFA enrollment.
3. Confirm recovery procedures.
4. Review admin privileges and access rules.

### Verification

- [ ] Merchant accounts cannot access admin operations.
- [ ] Sensitive admin access is logged.
- [ ] Shop suspension operates correctly.
- [ ] Dashboard figures reconcile with database records.
- [ ] Permissions are enforced through the API.

---

## Phase 14 — PWA and Android application

### Codex builds

- Installable PWA.
- Safe offline caching.
- Capacitor merchant application.
- Android adaptive icons.
- Splash screen.
- Deep links.
- Push notifications.
- APK and AAB builds.
- Secure credential storage.
- Update strategy.

### Your manual steps

1. Confirm the Android package identifier.
2. Prepare a Google Play developer account if public distribution is planned.
3. Configure approved notification credentials.
4. Create and securely back up the application signing key.
5. Install the APK on physical Android devices.
6. Complete Google Play declarations when applicable.

Signing keys must remain outside Git, for example under:

`%USERPROFILE%\.billkart\signing\`

Google Play has separate rules for payments for physical goods and digital software subscriptions. We should review the merchant subscription experience before Play distribution and avoid introducing non-compliant payment links. [Google Play payments policy](https://support.google.com/googleplay/android-developer/answer/9858738?hl=en)

### Verification

- [ ] PWA installs correctly.
- [ ] APK installs and launches.
- [ ] Real authentication works.
- [ ] Notifications arrive.
- [ ] Network changes recover safely.
- [ ] Signed release builds are reproducible.
- [ ] No confidential keys are bundled.

---

## Phase 15 — Advertising and local sponsorships

### Codex builds

- Local sponsored banner management.
- Creative approval.
- Geographic and category targeting.
- Scheduling.
- Impression and click analytics.
- Frequency limits.
- Sponsored labels.
- Feature flags.

### Your manual steps

1. Approve advertising categories.
2. Supply authorized promotional creatives.
3. Confirm merchant advertising agreements.
4. Apply for AdSense only after eligibility review.

### Important recommendation

Begin with directly managed local sponsored placements.

Google restricts ad placements on low-value screens, screens without sufficient publisher content and certain behavioral screens. A payment confirmation page may be unsuitable. [Google Publisher Policies](https://support.google.com/adsense/answer/10502938?hl=en)

We should evaluate Google ads on eligible content-rich pages separately.

### Verification

- [ ] Advertising cannot interfere with payment.
- [ ] Token and receipt remain immediately visible.
- [ ] No personal payment details are passed to ad providers.
- [ ] Disabled campaigns disappear.
- [ ] Ad failures do not affect ordering.

This phase may remain disabled at launch without blocking the billing product.

---

## Phase 16 — Production infrastructure and CI/CD

### Codex builds

- Terraform infrastructure.
- AWS container services.
- Production networking.
- Managed Redis configuration.
- Database connectivity.
- Separate staging environment.
- GitHub Actions deployments.
- Secret management.
- Monitoring and alerts.
- Database backups.
- Rollback procedures.

### Your manual steps

1. Purchase the approved domain.
2. Configure Cloudflare DNS access.
3. Create the AWS account with MFA.
4. Approve hosting budgets.
5. Create production Supabase and Vercel projects.
6. Configure approved deployment identities.
7. Provide protected production credentials through managed secret stores.

### Verification

- [ ] Staging deployment succeeds.
- [ ] HTTPS and WebSockets work.
- [ ] Production secrets remain isolated.
- [ ] Backup restoration is demonstrated.
- [ ] Rollback is demonstrated.
- [ ] Monitoring alerts are received.
- [ ] Deployment health checks pass.

---

## Phase 17 — Security, performance and disaster recovery

### Codex performs

- Threat modelling.
- Authorization verification.
- Dependency review.
- Secret scanning.
- Browser accessibility testing.
- Real-device testing.
- Payment reconciliation testing.
- Controlled concurrency testing.
- k6 load testing.
- Worker recovery testing.
- Backup restoration.
- Failure and recovery exercises.
- Privacy readiness review.

### Your manual steps

1. Approve the staging load-testing budget.
2. Confirm the authorized staging environment.
3. Review operational and incident-response procedures.
4. Arrange independent security and compliance review before broad public rollout.

### Verification

- [ ] No unresolved critical security findings.
- [ ] No unresolved high-severity payment or tenant-isolation defects.
- [ ] 1,000-user qualification passes.
- [ ] Higher load stages are measured and documented.
- [ ] Payment records reconcile.
- [ ] Recovery objectives are demonstrated.
- [ ] No unresolved data-loss defects.

We should target a recovery point of five minutes or less and recovery within one hour for critical production data, subject to provisioned infrastructure and demonstrated recovery tests.

---

## Phase 18 — Controlled merchant pilot

### Codex supports

- Production feature flags.
- Controlled merchant activation.
- Live payment verification.
- Operational monitoring.
- Defect triage.
- Merchant onboarding documentation.
- Support procedures.
- Business analytics.

### Your manual steps

1. Recruit approximately 3–5 pilot shops.
2. Complete merchant agreements and KYC.
3. Install physical QR stands.
4. Train owners and staff.
5. Authorize low-value live payment and refund tests.
6. Collect direct merchant feedback.
7. Confirm received settlements.

### Verification

- [ ] Authentic customer transactions succeed.
- [ ] Physical QR codes are usable.
- [ ] Merchant devices reliably receive paid orders.
- [ ] Live settlement amounts reconcile.
- [ ] Refund workflows succeed.
- [ ] WhatsApp delivery complies with customer choices.
- [ ] Merchant feedback is documented.
- [ ] Pilot defects are resolved.

I recommend running this pilot through multiple peak business periods before opening registration broadly.

---

## Phase 19 — Production launch

### Codex prepares

- Production release candidate.
- Final deployment.
- Release notes.
- Database migration plan.
- Operational dashboards.
- Incident-response runbooks.
- Customer-support documentation.
- Merchant onboarding guides.
- Emergency feature controls.
- Post-launch monitoring.

### Your manual steps

1. Approve the final production release.
2. Confirm legal and privacy documents.
3. Confirm live payment and messaging approvals.
4. Confirm support availability.
5. Approve public merchant registration.
6. Authorize the production rollout.

### Final launch criteria

- [ ] Real UPI payments and settlements verified.
- [ ] Real WhatsApp messaging verified.
- [ ] Authentication and MFA verified.
- [ ] Tenant isolation verified.
- [ ] Subscription enforcement verified.
- [ ] Refunds and financial reporting verified.
- [ ] Backup restoration verified.
- [ ] Mobile and PWA verified.
- [ ] Measured capacity supports the announced rollout.
- [ ] Privacy and tax obligations reviewed.
- [ ] Rollback procedure verified.
- [ ] You explicitly approve production launch.

Roll out progressively.

**5 shops → 25 shops → 100 shops → 500 shops → 1,000+ shops.**

Increase capacity and merchant activation according to measured reliability.
