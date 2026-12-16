# BillKart delivery register

Read alongside [the original roadmap](master-plan.md). Branch numbers reflect actual commits. They do not certify completion of every planned item. Use one owner review, commit, push and CI gate per authorized master-plan phase. Group the remaining features of that phase together when authorized. Carry unresolved dependencies forward explicitly and keep distinct phases separate. Use the owner's later requirements for cash, external records, card and staff sales throughout.

| Planned milestone | Delivered evidence | Remaining work |
| --- | --- | --- |
| 0–1 foundations and brand | Local stack, CI, bilingual landing and draft policy pages | Final legal review before launch |
| 2 identity | Supabase Google and email, admin MFA, membership policies | Phone sign-in depends on SMS setup |
| 3 shops | Profile, hours, roles, invitations, registration preference | Staff revocation and provider verification remain open |
| 4 catalogue and QR | Actual branches 04 and 05 cover bilingual listings, availability, revocable shop QR and printing plus [08a variants](phase-08a-variants.md) at 861e55c. [08b modifiers](phase-08b-modifiers.md) at 5330868. [08c fixed pack weights](phase-08c-weight-units.md) at 6f01cee. [08d product images](phase-08d-product-images.md) at 76363f2. [08e scheduled menus](phase-08e-scheduled-menus.md) at 6292d2d. [Counter QR management](phase-04-counter-qr.md) at 5817bdd | Physical print and phone scans on a reachable test origin |
| 5 guest checkout | Branches 05–07 cover cart, quotation and cash submission. 08b adds optional per-serving customization. [Grouped guest checkout](phase-05-guest-checkout.md) adds parcel charges, optional pickup identity, consent recording, merchant-funded offers and interrupted checkout recovery at [c8eaf0a](https://github.com/JayaSurya404/BillKart404/actions/runs/49867414307) | Physical phone checks |
| 6 lifecycle | Branches 07–08 cover QR cash, snapshots, expiry, paid tokens and active queue. [Grouped lifecycle](phase-06-order-lifecycle.md) adds staff cash bills, printing, cancellation and stock reservation/release at [43837d8](https://github.com/JayaSurya404/BillKart404/actions/runs/49873060579) | Physical printer coverage remains to be evidenced |
| 7A gateway | [Razorpay test integration](phase-07a-razorpay.md) verified two sandbox UPI captures, signed HTTPS events, a failed attempt, receipt recovery, digest deduplication and one token per order | Owner approved de1383e, [CI passed](https://github.com/JayaSurya404/BillKart404/actions/runs/49886877977). Carry forward signed-in counter checkout, physical devices and provider redelivery checks |
| 7B finance | [Local finance and sandbox evidence](phase-07b-finance.md) includes two processed refunds, journal, settlement import, payout report and review alerts | Await owner verification. No sandbox batches returned. Carry forward positive settlement and reversal evidence, linked-account approval, KYC, fee decisions and independent live verification. |
| 8 operations | See phase-08-kitchen.md | Physical two-device and recovery exercises, gateway event source once verified |
| 9–19 | Follow the original roadmap | Pending, including custom-weight billing in Phase 9 |

## Recovery order

08a through 08e recover catalogue work from planned Phase 4. Phase 6 passed its gate. Phase 7A passed its gate. Phase 7B awaits owner verification and approval before committing. Preserve physical receipts, independent fulfilment and payment states, external UPI/card attribution and cash drawer reconciliation. Keep unconfigured providers unavailable. Require explicit approval for external sends, live charges, and production changes. Update this register with evidence at each gate.
