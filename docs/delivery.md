# BillKart delivery register

Read alongside [the original roadmap](master-plan.md). Branch numbers reflect actual commits. They do not certify completion of every planned item. Keep each recovery milestone separate and verify it before publishing. Use the owner's later requirements for cash, external records, card and staff sales throughout.

| Planned milestone | Delivered evidence | Remaining work |
| --- | --- | --- |
| 0–1 foundations and brand | Local stack, CI, bilingual landing and draft policy pages | Final legal review before launch |
| 2 identity | Supabase Google and email, admin MFA, membership policies | Phone sign-in depends on SMS setup |
| 3 shops | Profile, hours, roles, invitations, registration preference | Staff revocation and provider verification remain open |
| 4 catalogue and QR | Actual branches 04 and 05 cover bilingual listings, availability, revocable shop QR and printing plus [08a variants](phase-08a-variants.md) at 861e55c. [08b modifiers](phase-08b-modifiers.md) at 5330868. [08c fixed pack weights](phase-08c-weight-units.md) at 6f01cee. [08d product images](phase-08d-product-images.md) await owner verification | Scheduled menus, separate counter codes and physical phone checks |
| 5 guest checkout | Branches 05–07 cover cart, quotation and cash submission. 08b adds optional per-serving customization | Parcel charges, optional identity, consent history, funded offers and recovery across interrupted checkout |
| 6 lifecycle | Branches 07–08 cover QR cash, snapshots, expiry, paid tokens and active queue | Staff-created orders without phones, cancellation and stock reservation/release |
| 7A–B gateway and finance | Branch 07 implemented cash only | Real Razorpay test checkout, signed webhooks, recovery, verified tokens, settlement, refunds, journal, payout and reconciliation. No gateway capture may be inferred from a manual receipt. |
| 8 operations | See phase-08-kitchen.md | Physical two-device and recovery exercises, gateway event source once verified |
| 9–19 | Follow the original roadmap | Pending, including custom-weight billing in Phase 9 |

## Recovery order

After Phase 8 verification, address the remaining catalogue and checkout dependencies, then staff-assisted billing, cancellation and stock. Follow with the real gateway and reconciliation milestones before advancing past the corresponding dependencies. Preserve physical receipts, independent fulfilment and payment states, external UPI/card attribution and cash drawer reconciliation. Keep unconfigured providers unavailable. Require explicit approval for external sends, live charges, and production changes. Update this register with evidence at each gate.
