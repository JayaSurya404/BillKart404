# BillKart delivery register

Read alongside [the original roadmap](master-plan.md). Branch numbers reflect actual commits. They do not certify completion of every planned item. Use one owner review, commit, push and CI gate per authorized master-plan phase. Group the remaining features of that phase together when authorized. Carry unresolved dependencies forward explicitly and keep distinct phases separate. Use the owner's later requirements for cash, external records, card and staff sales throughout.

| Planned milestone | Delivered evidence | Remaining work |
| --- | --- | --- |
| 0–1 foundations and brand | Local stack, CI, bilingual landing and draft policy pages | Final legal review before launch |
| 2 identity | Supabase Google and email, admin MFA, membership policies | Phone sign-in depends on SMS setup |
| 3 shops | Profile, hours, roles, invitations, registration preference | Staff revocation and provider verification remain open |
| 4 catalogue and QR | Actual branches 04 and 05 cover bilingual listings, availability, revocable shop QR and printing plus [08a variants](phase-08a-variants.md) at 861e55c. [08b modifiers](phase-08b-modifiers.md) at 5330868. [08c fixed pack weights](phase-08c-weight-units.md) at 6f01cee. [08d product images](phase-08d-product-images.md) at 76363f2. [08e scheduled menus](phase-08e-scheduled-menus.md) at 6292d2d. [Counter QR management](phase-04-counter-qr.md) at 5817bdd | Physical print and phone scans on a reachable test origin |
| 5 guest checkout | Branches 05–07 cover cart, quotation and cash submission. 08b adds optional per-serving customization. [Grouped guest checkout](phase-05-guest-checkout.md) adds parcel charges, optional pickup identity, consent recording, merchant-funded offers and interrupted checkout recovery locally | Owner verification of pricing and bilingual consent, physical phone checks |
| 6 lifecycle | Branches 07–08 cover QR cash, snapshots, expiry, paid tokens and active queue | Staff-created orders without phones, cancellation and stock reservation/release |
| 7A–B gateway and finance | Branch 07 implemented cash only | Real Razorpay test checkout, signed webhooks, recovery, verified tokens, settlement, refunds, journal, payout and reconciliation. No gateway capture may be inferred from a manual receipt. |
| 8 operations | See phase-08-kitchen.md | Physical two-device and recovery exercises, gateway event source once verified |
| 9–19 | Follow the original roadmap | Pending, including custom-weight billing in Phase 9 |

## Recovery order

08a through 08e recover catalogue work from planned Phase 4. After Phase 5 owner verification, approval, push and green CI, continue with Phase 6 lifecycle work under one gate. Follow with the real gateway and reconciliation milestones before advancing past the corresponding dependencies. Preserve physical receipts, independent fulfilment and payment states, external UPI/card attribution and cash drawer reconciliation. Keep unconfigured providers unavailable. Require explicit approval for external sends, live charges, and production changes. Update this register with evidence at each gate.
