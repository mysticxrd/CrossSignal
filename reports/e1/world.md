# E1 world report: the baseline

**BUILT: the world generator, the trigger, the causes and decoy the cases below inject, and their answer keys. SIMULATED: every order and payment, following GA4's real daily revenue. PLANNED: the bad deploy, the agent and the checklist baseline.**

| | |
|---|---|
| World version | `e1-world-13` |
| Seed | `baseline` |
| World hash | `fdc5253255c4c91e4801305c22501a4ed0e199cfcc38438f009a126bbcf09303` |
| Days | 2026-11-02 to 2026-12-13 (GA4 2020-11-02 to 2020-12-13), 42 |
| Orders | 3291: 3051 paid, 240 failed at payment |
| Possible "now" hours | 649, 2026-11-10 00:00 to 2026-12-07 00:00 IST |

## Trigger crossings (Fix F2)

The trigger crosses when store revenue paid in the trailing 24 h is at least 25% below the same 24 h 7 days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within 10% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.

Seed `baseline`: 103 crossing hours in **5 distinct crossing windows**.

Across 20 seeds (`baseline`, `sweep-1` to `sweep-19`): 5 windows. **Distinct crossing windows: 5** (the fewest; gate: at least 6, fail).

**No-cause cases share windows** (Fix F10, the owner's choice): development no-cause cases freeze "now" in windows 1 and 4, held-out ones in windows 2, 3, 5, and the clustered check (ticket 26) counts each window once.

| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in | No-cause set |
|---|---|---|---|---|---|---|
| 1 | 2026-11-10 00:00 | 17 | 54.46% | 2026-11-10 18:00 | no | development |
| 2 | 2026-11-15 14:00 | 24 | 27.24% | 2026-11-16 15:00 | no | held-out |
| 3 | 2026-11-26 23:00 | 18 | 29.46% | 2026-11-28 12:00 | dip | held-out |
| 4 | 2026-12-02 00:00 | 32 | 38.32% | 2026-12-03 16:00 | comparison | development |
| 5 | 2026-12-06 13:00 | 12 | 31.72% | open at the last "now" | comparison | held-out |

Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.

The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7), each inside the spans of its set in `e1/development.mjs`. The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.

## Development cases (ticket 06)

15 cases. Each case's starts are drawn from its id; a draw that fails the counterfactual check (no cause, no dip; no decoy, the same dip) or has no answer key is rejected and the next one drawn, and the rejected count is shown. Each key is written by code from the injection and the frozen "now", and its SHA-256 is committed in `e1/development-keys.json`. Affected orders are those whose symptom shows by "now"; recoverable ones can still be put right then; the deadline is the earliest automatic refund among them.

| Case | Cause | Decoy | "Now" (IST) | Affected orders | Impact | Recoverable | Deadline (IST) | Rejected draws | Key SHA-256 |
|---|---|---|---|---|---|---|---|---|---|
| dev-01 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `d0fb9a46c0ff` |
| dev-02 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `1aa1ab2f1657` |
| dev-03 | none |  | 2026-12-01 20:00 | 0 | ₹0 | ₹0 |  | 0 | `695454e79470` |
| dev-04 | none | refund_664 | 2026-12-01 22:00 | 0 | ₹0 | ₹0 |  | 0 | `2ccec877683b` |
| dev-05 | plugin_670 |  | 2026-12-04 10:00 | 5 | ₹25,255 | ₹25,255 | 2026-12-07 03:01 | 0 | `de746bb57ca7` |
| dev-06 | plugin_670 | refund_664 | 2026-11-24 09:00 | 77 | ₹8,18,901 | ₹6,70,858 | 2026-11-24 09:22 | 0 | `31da8a4260f9` |
| dev-07 | late_authorization |  | 2026-11-21 15:00 | 41 | ₹5,32,996 | ₹5,09,396 | 2026-11-22 19:44 | 0 | `c0faed3dc1d2` |
| dev-08 | late_authorization |  | 2026-12-04 16:00 | 20 | ₹1,28,982 | ₹95,051 | 2026-12-07 05:31 | 0 | `589a22cf67d6` |
| dev-09 | webhook_disabled |  | 2026-11-14 11:00 | 42 | ₹2,85,342 | ₹2,85,342 |  | 1 | `02832bcc2bdd` |
| dev-10 | webhook_disabled |  | 2026-11-26 20:00 | 17 | ₹1,27,371 | ₹1,27,371 |  | 0 | `9c50eac203a6` |
| dev-11 | webhook_delayed |  | 2026-11-19 12:00 | 21 | ₹1,66,426 | ₹0 |  | 0 | `14e40d3a9b0a` |
| dev-12 | webhook_delayed |  | 2026-12-01 18:00 | 31 | ₹1,54,244 | ₹0 |  | 0 | `46fd17f144eb` |
| dev-13 | upi_outage |  | 2026-11-26 12:00 | 29 | ₹1,97,275 | ₹0 |  | 1 | `00f09c342867` |
| dev-14 | upi_outage |  | 2026-11-18 22:00 | 17 | ₹1,39,427 | ₹0 |  | 2 | `1cb7fb60c426` |
| dev-15 | traffic_drop |  | 2026-11-24 19:00 | 0 | ₹0 | ₹0 |  | 0 | `e094404d5a79` |

Run `node scripts/run-e1-world-report.mjs` to regenerate this report, the fixture and the development keys; add `--check` to verify all three byte for byte.
