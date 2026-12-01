# E1 world report: the baseline

**BUILT: the world generator, the trigger, the causes and decoy the cases below inject, and their answer keys. SIMULATED: every order and payment, following GA4's real daily revenue. PLANNED: the outage, the bad deploy and the traffic drop, the agent and the checklist baseline.**

| | |
|---|---|
| World version | `e1-world-12` |
| Seed | `baseline` |
| World hash | `fda4052d1ffc413271adc77e6ff9d1343e33407f057cecdf3b691428c2a8b2f9` |
| Days | 2026-11-02 to 2026-12-13 (GA4 2020-11-02 to 2020-12-13), 42 |
| Orders | 3325: 3051 paid, 274 failed at payment |
| Possible "now" hours | 649, 2026-11-10 00:00 to 2026-12-07 00:00 IST |

## Trigger crossings (Fix F2)

The trigger crosses when store revenue paid in the trailing 24 h is at least 25% below the same 24 h 7 days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within 10% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.

Seed `baseline`: 112 crossing hours in **5 distinct crossing windows**.

Across 20 seeds (`baseline`, `sweep-1` to `sweep-19`): 5 windows. **Distinct crossing windows: 5** (the fewest; gate: at least 6, fail).

**No-cause cases share windows** (Fix F10, the owner's choice): development no-cause cases freeze "now" in windows 1 and 4, held-out ones in windows 2, 3, 5, and the clustered check (ticket 26) counts each window once.

| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in | No-cause set |
|---|---|---|---|---|---|---|
| 1 | 2026-11-10 00:00 | 19 | 54.46% | 2026-11-10 22:00 | no | development |
| 2 | 2026-11-15 10:00 | 27 | 26.97% | 2026-11-16 15:00 | no | held-out |
| 3 | 2026-11-26 23:00 | 20 | 28.95% | 2026-11-28 15:00 | dip | held-out |
| 4 | 2026-12-01 20:00 | 41 | 27.60% | 2026-12-03 22:00 | dip, comparison | development |
| 5 | 2026-12-06 20:00 | 5 | 34.62% | open at the last "now" | comparison | held-out |

Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.

The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7), each inside the spans of its set in `e1/development.mjs`. The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.

## Development cases (ticket 06)

14 cases. Each case's starts are drawn from its id; a draw that fails the counterfactual check (no cause, no dip; no decoy, the same dip) or has no answer key is rejected and the next one drawn, and the rejected count is shown. Each key is written by code from the injection and the frozen "now", and its SHA-256 is committed in `e1/development-keys.json`. Affected orders are those whose symptom shows by "now"; recoverable ones can still be put right then; the deadline is the earliest automatic refund among them.

| Case | Cause | Decoy | "Now" (IST) | Affected orders | Impact | Recoverable | Deadline (IST) | Rejected draws | Key SHA-256 |
|---|---|---|---|---|---|---|---|---|---|
| dev-01 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `69f3c0b54c89` |
| dev-02 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `8763093b6377` |
| dev-03 | none |  | 2026-12-01 20:00 | 0 | ₹0 | ₹0 |  | 0 | `7ffce26db0a0` |
| dev-04 | none | refund_664 | 2026-12-01 23:00 | 0 | ₹0 | ₹0 |  | 0 | `f985b2712dce` |
| dev-05 | plugin_670 |  | 2026-12-04 14:00 | 18 | ₹87,703 | ₹87,703 | 2026-12-06 23:09 | 0 | `adf0b140bebb` |
| dev-06 | plugin_670 | refund_664 | 2026-11-22 12:00 | 32 | ₹2,95,302 | ₹2,95,302 | 2026-11-23 15:57 | 0 | `6fae62789811` |
| dev-07 | late_authorization |  | 2026-11-20 20:00 | 26 | ₹3,74,643 | ₹3,52,513 | 2026-11-22 19:06 | 0 | `2fa8341c3dd4` |
| dev-08 | late_authorization |  | 2026-12-04 20:00 | 29 | ₹1,82,433 | ₹1,15,576 | 2026-12-07 06:58 | 0 | `009597bf877a` |
| dev-09 | webhook_disabled |  | 2026-11-14 18:00 | 41 | ₹2,55,452 | ₹2,55,452 |  | 1 | `017736c115e2` |
| dev-10 | webhook_disabled |  | 2026-11-26 16:00 | 13 | ₹92,375 | ₹92,375 |  | 0 | `b7b6648f679d` |
| dev-11 | webhook_delayed |  | 2026-11-19 16:00 | 27 | ₹2,47,706 | ₹0 |  | 0 | `eb95fadbabea` |
| dev-12 | webhook_delayed |  | 2026-12-01 17:00 | 17 | ₹84,831 | ₹0 |  | 0 | `051dda960973` |
| dev-13 | upi_outage |  | 2026-11-26 15:00 | 23 | ₹1,57,863 | ₹0 |  | 1 | `0c5b423662bd` |
| dev-14 | upi_outage |  | 2026-11-29 14:00 | 22 | ₹1,80,166 | ₹0 |  | 0 | `53e203350391` |

Run `node scripts/run-e1-world-report.mjs` to regenerate this report, the fixture and the development keys; add `--check` to verify all three byte for byte.
