# Phase 5 guest checkout

Local verification on codex/phase-05-guest-checkout. Migration 014 extends existing cash orders. No gateway or external sends.

## Pricing and v1 contract

Owner menu reads include checkout. POST /v1/shops/checkout?shop_id=… takes integer revision (initially zero), fee, minimum, cap in paise, percent (0–100) and daily (0–100000). The UI accepts rupees. A stale revision returns 409. PostgreSQL enforces owner scope and audits edits.

Both fee and discount start disabled. One automatic merchant-funded offer applies to the item subtotal including modifiers once the minimum is reached. Round down to paise and limit the saving by the cap and subtotal minus one paisa, even at 100%. Add the flat parcel fee last. A positive percentage requires a positive cap and daily limit. The shop-wide limit counts paid and unexpired pending discounted orders by creation day in India, including earlier rule revisions. Expired unpaid reservations release capacity. Shop serialization prevents competing counter orders taking the same last use. A quote reserves nothing.

Send parcel with the cart. POST /v1/public/menu/{code}/cash with attempt, lines, parcel, fee and saving from the quote. Stale prices require a fresh quote. The receipt includes parcel, fee, saving, total and has_pickup. Reload checks the attempt without lines, using the same browser session. New orders require a proof bound to the menu and session. Existing orders without proof retain legacy lookup. The browser keeps an attempt marker alongside the existing cart. Clearing storage or losing the one-day session cookie can prevent recovery. Check with staff before placing another order.

## Pickup privacy

Anonymous orders remain available. An optional pickup nickname requires explicit consent with the matching pickup-v1-en or pickup-v1-ta notice. No phone number or marketing permission is collected. Store the notice version and time, encrypt the nickname with AES-GCM bound to shop and attempt, and restrict display to active counter lookup. Kitchen receives the parcel flag. Send attempt and forget=true to erase the nickname and timestamp withdrawal. The cleanup worker processes up to 200 eligible rows per minute after collection, unpaid expiry or 24 hours. Monitor backlog and worker availability.

## Local checks

With Docker Desktop running, from D:\BillKart404 run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra` and `pnpm dev`. Run `pnpm verify` separately.

- 49 API tests passed, including stale pricing, role and recovery denial and withdrawal. Local queue tests covered 16 concurrent orders and eight attempts across two counters for one remaining redemption. Exactly one received it. These checks do not establish production capacity.
- Chrome at 320px recovered a single order after the response was dropped following server acceptance. ₹348.50 + ₹5 − ₹20 = ₹333.50. Checked nickname removal and browser storage. Cart regression covered 320, 390 and 1280px.
- Owner review pending. In Shops open the menu editor and Parcel fee & offers. Try ₹5, 10%, ₹100 minimum, ₹20 cap and one use daily. Check English and Tamil wording, anonymous and named checkout, receipt reload and nickname removal on a phone. Restore the original settings afterwards.

## Rollback

Prefer a forward fix. Pause submissions, settle pending orders, disable discounts and fees, back up PostgreSQL and the encryption key securely, then stop services. If reverting to 5817bdd, replay `pnpm infra` retaining the new columns, history and snapshots. Keep guest order routes offline because legacy functions lack session proof checks. Maintain nickname cleanup while reverted. Restore migration 014 and verify recovery isolation, cleanup and receipt totals before reopening.
