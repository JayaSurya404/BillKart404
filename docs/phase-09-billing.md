# Phase 9 · Retail and service billing

## Owner verification

Start Docker Desktop. From `D:\BillKart404` run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra` and `pnpm dev`. Sign in at http://127.0.0.1:3000/shops and choose Billing & services.

1. Preview Filter Coffee and Ginger Tea at the local test shop. Expect ₹37.50 with the existing prices. Check Cash, External UPI and External card. Previewing reserves nothing and posts nothing.
2. For a custom weight use a product with a catalogue weight. A 500 g pack priced at ₹25.50 gives ₹6.38 for 125 g. Set SKU and barcode in Stock & codes. Type or scan the exact code followed by Enter. Review the correct product when a code is ambiguous.
3. Only confirm a receipt after collecting payment. Never enter a guest order again here. For a service sale select the token option and check Skip → Recall → Call → Finish. Refresh after changes from another tab.
4. Open Daily closing for the IST calendar date. Compare the register and order totals against their respective records. Select a document number to reprint or save PDF. Record a full credit only after returning the money through the original payment method. Restock usable items separately.

## Contract and decisions

Migration 019 adds owner-scoped retail metadata, per-series counters, immutable billing records and service turns. The API uses the existing authenticated transaction, PostgreSQL row policies and per-shop locks. Every document snapshot uses AES-GCM with shop and document number bound as associated data. Access, stock edits and lifecycle changes are audited. Keep SHOP_KEY and backups protected.

POST `/v1/shops/billing?shop_id=<uuid>` through the same-origin merchant route accepts a discriminated action. Only shop owners can use this register. Redis limits it to 120 requests per shop per minute. Access fails closed during an outage.

- `view` accepts an optional day or document number. Open service turns are independent of the closing date.
- `setup` assigns a product's unique SKU, numeric barcode, HSN/SAC and tax rate in basis points. `adjust` changes whole units with a revision and reason. Existing reservations remain protected. When a tracked pack is opened the register consumes whole packs and retains unspent grams for subsequent counter sales. Guest sales continue to use whole packs. Reconcile loose stock before changing units or disabling tracking.
- `sale` takes a request UUID, distinct product IDs with integer quantities in grams or units, tender and service flag. A first request returns a quote. Confirm with the same inputs and quote digest. Prices, availability, tax and stock are checked again. Reuse the same UUID and body after transport failures. After reloading check history before starting another sale. Conflicts return 409. Payment recording creates no gateway transaction.
- `turn` requires number, expected revision and stage. One active service desk per shop. Skipped turns retain their token. `credit` requires original number, request UUID, return reason and explicit return confirmation. Only one full credit is supported per register bill. A credit closes an unfinished turn. Gateway refunds continue through Finance.
- Register numbers use document prefix, financial year starting in April and seven consecutive digits per shop and series. Service tokens have a separate daily sequence. Gross is rounded half-up per line in paise. Included tax is rounded once, then split with any odd paise assigned to SGST. Daily closing combines counter documents with received orders and processed refunds by posting date before fees. Test UPI remains separate. Finance continues to show the order ledger. Closing is a report, without drawer balancing or a period lock.

## Limits and evidence

Local templates cover unregistered receipts, regular tax invoices and composition bills of supply for local walk-in sales under ₹50,000. HSN/SAC and rate classification are merchant inputs. See the [CBIC invoice rules](https://cbic-gst.gov.in/gst-invoice-rules.html) for background. No compliance approval is implied. Obtain accountant review of formats, applicable rates, rounding and numbering before actual use. Interstate, B2B, e-invoicing, partial credit notes, hardware integration beyond keyboard scanners and tax filing are outside this implementation.

On 17 December 2026 the signed-in owner previewed ₹37.50 with an external card label. No payment was recorded. The register showed ₹0 sales and separate test UPI of ₹15. The existing shop had no available weighted product. Isolated rollback tests covered 1,000 gram quantities, inclusive tax splits, fiscal boundaries, insufficient stock, loose grams, price changes, historical reprints, duplicate requests, full credit, service skips, closing totals and cross-shop denial. All 56 API tests passed. Browser regressions covered the cart at three widths and cash checkout. Queue smoke testing covered 16 tokens and failed Redis delivery recovery. No billing throughput or production capacity claim. Catalogue and daily document reads remain unpaginated. Physical print, saved PDF, scanner and merchant workflows need owner verification.

## Rollback

Pause sales, finish open turns and back up the database and encryption key. Record loose grams and reconcile the register before switching the app back to 67b58c4. Preserve migration 019 tables and posted stock changes. Older code cannot view the new documents. Restore the updated code, rerun `pnpm infra` and compare document sequences, stock and closing totals before reopening.
