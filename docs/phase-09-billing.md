# Phase 9 · Retail and service billing

## Owner verification

Start Docker Desktop. From the active worktree root run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra` and `pnpm dev`. Sign in at http://127.0.0.1:3000/shops and choose Billing & services.

1. Preview Filter Coffee and Ginger Tea at the local test shop. On 22 December 2026 the signed-in Madurai preview showed ₹25 plus ₹15 for a total of ₹40. No sale was posted. Recheck current prices if the catalogue changes. Check Cash, External UPI and External card. Previewing reserves nothing and posts nothing.
2. For a custom weight use a product with a catalogue weight. A 500 g pack priced at ₹25.50 gives ₹6.38 for 125 g. Set SKU and barcode in Stock & codes. Type or scan the exact code followed by Enter. Review the correct product when a code is ambiguous.
3. Only confirm a receipt after collecting payment. Never enter a guest order again here. For a service sale select the token option and check Skip → Recall → Call → Finish. Refresh after changes from another tab.
4. Open Daily closing for the IST calendar date. Compare the register and order totals against their respective records. Select a document number to reprint or save PDF. Record a partial or full credit only after returning the money through the original payment method. Restock usable items separately.

## Contract and decisions

Migration 019 adds owner-scoped retail metadata, per-series counters, immutable billing records and service turns. The API uses the existing authenticated transaction, PostgreSQL row policies and per-shop locks. Every document snapshot uses AES-GCM with shop and document number bound as associated data. Access, stock edits and lifecycle changes are audited. Keep SHOP_KEY and backups protected.

POST `/v1/shops/billing?shop_id=<uuid>` through the same-origin merchant route accepts a discriminated action. Only shop owners can use this register. Redis limits it to 120 requests per shop per minute. Access fails closed during an outage.

- `view` accepts an optional day or document number. Open service turns are independent of the closing date.
- `setup` assigns a product's unique SKU, numeric barcode, HSN/SAC and tax rate in basis points. `adjust` changes whole units with a revision and reason. Existing reservations remain protected. When a tracked pack is opened the register consumes whole packs and retains unspent grams for subsequent counter sales. Guest sales continue to use whole packs. Reconcile loose stock before changing units or disabling tracking.
- `sale` takes a request UUID, distinct product IDs with integer quantities in grams or units, tender and service flag. A first request returns a quote. Confirm with the same inputs and quote digest. Prices, availability, tax and stock are checked again. Reuse the same UUID and body after transport failures. After reloading check history before starting another sale. Conflicts return 409. Payment recording creates no gateway transaction.
- `turn` requires number, expected revision and stage. One active service desk per shop. Skipped turns retain their token. `credit` requires original number, request UUID, return reason and explicit return confirmation. Multiple credits are supported after 034. Only the final credit closes an unfinished turn. Gateway refunds continue through Finance.
- Register numbers use document prefix, financial year starting in April and seven consecutive digits per shop and series. Service tokens have a separate daily sequence. Gross is rounded half-up per line in paise. Included tax is rounded once, then split with any odd paise assigned to SGST. Daily closing combines counter documents with received orders and processed refunds by posting date before fees. Test UPI remains separate. Finance continues to show the order ledger. Cash drawer counts compare against expected cash including returns. Closing does not lock a period.

## Limits and evidence

Local templates cover unregistered receipts, regular tax invoices and composition bills of supply for local walk-in sales under ₹50,000. HSN/SAC and rate classification are merchant inputs. See the [CBIC invoice rules](https://cbic-gst.gov.in/gst-invoice-rules.html) for background. No compliance approval is implied. Obtain accountant review of formats, applicable rates, rounding and numbering before actual use. Interstate, B2B, e-invoicing, hardware integration beyond keyboard scanners and tax filing are outside this implementation.

On 17 December 2026 the signed-in owner previewed ₹37.50 with an external card label. No payment was recorded. The register showed ₹0 sales and separate test UPI of ₹15. The existing shop had no available weighted product. Isolated rollback tests covered 1,000 gram quantities, inclusive tax splits, fiscal boundaries, insufficient stock, loose grams, price changes, historical reprints, duplicate requests, full credit, service skips, closing totals and cross-shop denial. All 56 API tests passed. Browser regressions covered the cart at three widths and cash checkout. Queue smoke testing covered 16 tokens and failed Redis delivery recovery. No billing throughput or production capacity claim. Catalogue and daily document reads remain unpaginated. See the later PDF checks below. Physical print, scanner and merchant workflows need owner verification.

## Partial credits and print checks

Apply 034 after 033 with register writes paused. The migration preserves old credits at position zero, replaces the one-note limit with a unique position per original and checks the original payment method, remaining gross, tax and taxable amount. Keep the existing shop lock and request UUID constraint. Check for a single sale and reconcile any pending return before resuming writes.

For POST /v1/shops/billing, use action `credit_preview` and `original` to read the uncredited lines. Supply `lines` containing unique product IDs and positive integer qty in original units or grams for the proposed return. The preview has the original document identity, remaining selection, original tender, tax, prior_credit, final_credit and quote. It does not post a credit. Submit `credit` with the same selection, the quote as `confirm`, reason, returned=true and a fresh request UUID. Reuse that UUID and body after a transport failure. A legacy request without lines or confirmation can only reverse an untouched bill. Inspect history before retrying any uncertain result.

The API decrypts previous notes for that bill, so cost grows with the number of returns. It calculates each line from the original rounded amounts and subtracts cumulative allocations. A selection worth less than one paise after rounding, or leaving a zero-value remainder, requires a different quantity. Never reprice from current stock. No gateway call or automatic restock occurs. Partial credits leave service turns open. Reports apply negative amounts on the return date. Printed documents group local inclusive taxes by the stored rate. The samples are engineering fixtures and do not establish tax compliance.

From the worktree root with the local database running:

```powershell
uv run --frozen pytest apps/api/test_billing.py -q
pnpm --dir apps/web exec tsc app/billing/paper.tsx app/billing/scanner.ts --jsx react-jsx --module commonjs --target es2022 --skipLibCheck --outDir node_modules/.cache/billkart-print
node tests/billing_print.mjs
```

The rollback tests covered a 638 paise line returned in 255 and 383 paise portions, retries, stale quantities, database limits, owner isolation, service turns and drawer totals. The mixed-rate sale of 47600 paise less a 34100 paise credit left 13500 cash and 500 included tax. Chrome rendered the production paper component at 360 px and printed one A4 page per document. Open invoice.pdf and credit.pdf in apps/web/node_modules/.cache/billkart-print. The scanner checks cover leading zeroes, case, disabled items and collisions. Physical print, scanner hardware, cash counts, independent tax review and load testing remain outstanding.

For manual review use Billing & services, Daily closing, an original register receipt, then Check return balance. Enter a partial quantity, select the reason and review the credit. Only post after the corresponding money has been returned. Check the original receipt, remaining balance, drawer and service token after each posting.

## Rollback

For 034 pause writes and retain every document, key, trigger and position. Restore 8b9097d for read-only history if necessary. Do not recreate the old unique constraint after multiple credits. Correct forward and reconcile turns, tax and drawer totals before reopening.

### Original release rollback

Pause sales, finish open turns and back up the database and encryption key. Record loose grams and reconcile the register before switching the app back to 67b58c4. Preserve migration 019 tables and posted stock changes. Older code cannot view the new documents. Restore the updated code, rerun `pnpm infra` and compare document sequences, stock and closing totals before reopening.
