# Merchant-facing demo

A visitor plays the merchant. Their store's revenue has dropped. They follow a replayed investigation, see what is confirmed, likely and unknown, decide on a proposed fix, and watch what follows. A second incident shows the investigator recommending no change. The point to take away: **correcting six orders does not prove the revenue drop is solved.**

This is a hiring demo, so it must be understood quickly and must never overstate what is real.

## Owner's decisions

1. Guided simulation: the visitor plays the merchant.
2. The investigation is replayed progressively, with "Skip to findings". Replaced on 2026-12-29: one answer screen, with the checks in a list (`.scratch/simpler-merchant-demo/spec.md`).
3. Two contrasting incidents: one justified fix, one no change. The second is offered after the first.
4. What follows a decision is prepared in the simulator beforehand and chosen by the visitor's decision.
5. The investigation is a genuine recorded AI investigation. Making the recordings (tickets 10 and 13) and the simulator branches (tickets 11 and 14) each needs the owner's separate word. Until then every screen uses fictional examples that say so.
6. The first incident is finished and ready to share before the second is started, and its AI investigation is recorded right after ticket 04 (2026-12-25).

## Build order

01 to 04, then 10 (the first recording), 05 to 08, 11 (its simulator branches) and 12 (ready to share). Then the second incident: 09, 13, 14 and 15. Last, 16 cleans up every screen. Numbers are kept from before the order changed.

The recording comes early because a real investigation may not fit screens built on made-up data. If work stops after 12, the demo is complete but does not show the investigator choosing to do nothing, and it must not suggest that it does.

## Journey

1. **Alert.** ₹68,000 in the last 24 hours against ₹1,00,000 in the same hours a week earlier: 32% down, ₹32,000 less.
2. **Answer.** How much of the drop is explained, as one bar and its amounts. The findings and the checks are folded under it, each check naming what was checked, why, and what it showed.
3. **Findings.** Six orders worth ₹12,000 were paid in Razorpay but are still unpaid in WooCommerce. The other ₹20,000 is unexplained. Each finding reads Confirmed, Likely or Unknown.
4. **Evidence.** A finding opens the records behind it, and closing returns to the same place.
5. **Decision.** The action, the orders it touches, what it is worth, what stays unexplained, and that nobody is charged again. Approve or reject. An incident with no fix has no approval button.
6. **What follows.** Approved: which changes were applied and checked. Rejected: nothing changed and the incident closes. No change proposed: monitoring starts.
7. **48 hours later.** The visitor advances the simulated clock and sees how many more orders got stuck, and whether revenue recovered, is still down, or can't be told. This is kept apart from whether the fix was applied.
8. **What the two show.** The second incident ends with what the two incidents show together, and a way back to the first.

The numbers above are fictional.

## Rules

- A disclosure stays on every screen. Code writes it from what the incident's data says it is, so it never says "Recorded AI investigation" over an example written by hand.
- Confirmed, Likely and Unknown come from the evidence explorer's labels, never from whoever wrote the finding: Recorded and Calculated are Confirmed, Inferred is Likely, Unchecked and Unknown are Unknown. A finding with nothing behind it is Unknown.
- Confirmed is about the record or report. It never means the conclusion is proved.
- Evidence is what the evidence explorer prepares, unchanged. The demo adds no second set of labels.
- The visitor's choices live in browser memory. A refresh starts again.
- No model call, store write or payment happens in the public demo.
- The entry point is `/runs/merchant`, behind the existing read-only gate. The existing replay pages stay as they are.
- Private reviewer data, grades, answer keys and run identity never enter the demo.

## Model and code

| Part | Done by |
|---|---|
| Noticing the drop, and every figure | Code |
| Investigation and recommendation | A recorded AI investigation (fictional until tickets 10 and 13) |
| Whether a finding is confirmed, likely or unknown | Code, from the evidence |
| Approve or reject | The visitor |
| What was applied, and whether revenue recovered | Prepared beforehand in the simulator (fictional until tickets 11 and 14); code gives the verdict |

## When things go wrong

| Case | What happens |
|---|---|
| Incident data incomplete, inconsistent or mislabelled | It is refused with the reason and never shown |
| Evidence withheld | The incident is refused |
| No prepared branch for a decision | That decision is shown as unavailable, with no invented result |
| Approve clicked twice | One simulated execution |
| Some changes not applied | Said plainly, and only the applied orders count as recovered |
| Refresh or restart | Back to the alert |
| 100 or 1,000 visitors | The same static files; nothing is shared and nothing is written |

Rejected: a fresh AI investigation for each visitor. It costs money for every visit, can fail during an interview, and needs a public endpoint that spends.

## Proof bars

| Measure | Bar |
|---|---|
| First-time viewers who can say what was fixed and what stays unexplained | at least 4 of 5 |
| Time through the first incident | under two minutes |
| Findings whose standing matches the evidence | 100% |
| Decisions that show only their own prepared branch | 100% |
| Screens that carry the right disclosure | 100% |
| Model calls, store writes and payment operations during a visit | 0 |
| Evidence opened and closed returns to the same place | 100% |

## Evidence connection

The evidence explorer's ticket 04 owns the panel. The demo calls `openEvidence({ investigationId, claimId, returnTo })`, the interface that design proposed, and holds each finding's claim id. If that ticket is not merged when ticket 05 starts, ticket 05 waits.
