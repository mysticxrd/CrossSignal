# E1 world report: the baseline

**BUILT: the world generator, the trigger, the causes and decoy the cases below inject, and their answer keys. SIMULATED: every order and payment, following GA4's real daily revenue. PLANNED: the outage, the bad deploy and the traffic drop, the agent and the checklist baseline.**

| | |
|---|---|
| World version | `e1-world-11` |
| Seed | `baseline` |
| World hash | `210908884672a9e833a8e26ac1527257fa60c9bc5aad2a59949baba6cebc54e4` |
| Days | 2026-11-02 to 2026-12-13 (GA4 2020-11-02 to 2020-12-13), 42 |
| Orders | 3051 |
| Possible "now" hours | 649, 2026-11-10 00:00 to 2026-12-07 00:00 IST |

## Trigger crossings (Fix F2)

The trigger crosses when store revenue paid in the trailing 24 h is at least 25% below the same 24 h 7 days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within 10% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.

Seed `baseline`: 112 crossing hours in **5 distinct crossing windows**.

Across 20 seeds (`baseline`, `sweep-1` to `sweep-19`): 5 to 6 windows. **Distinct crossing windows: 5** (the fewest; gate: at least 6, fail).

**No-cause cases share windows** (Fix F10, the owner's choice): development no-cause cases freeze "now" in windows 1 and 4, held-out ones in windows 2, 3, 5, and the clustered check (ticket 26) counts each window once.

| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in | No-cause set |
|---|---|---|---|---|---|---|
| 1 | 2026-11-10 00:00 | 12 | 54.46% | 2026-11-10 18:00 | no | development |
| 2 | 2026-11-15 12:00 | 24 | 26.35% | 2026-11-16 13:00 | no | held-out |
| 3 | 2026-11-26 23:00 | 22 | 32.32% | 2026-11-28 09:00 | dip | held-out |
| 4 | 2026-12-01 22:00 | 45 | 27.51% | 2026-12-03 23:00 | dip, comparison | development |
| 5 | 2026-12-06 15:00 | 9 | 31.04% | open at the last "now" | comparison | held-out |

Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.

The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7), each inside the spans of its set in `e1/development.mjs`. The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.

## Development cases (ticket 06)

12 cases. Each case's starts are drawn from its id; a draw that fails the counterfactual check (no cause, no dip; no decoy, the same dip) or has no answer key is rejected and the next one drawn, and the rejected count is shown. Each key is written by code from the injection and the frozen "now", and its SHA-256 is committed in `e1/development-keys.json`. Affected orders are those whose symptom shows by "now"; recoverable ones can still be put right then; the deadline is the earliest automatic refund among them.

| Case | Cause | Decoy | "Now" (IST) | Affected orders | Impact | Recoverable | Deadline (IST) | Rejected draws | Key SHA-256 |
|---|---|---|---|---|---|---|---|---|---|
| dev-01 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `28c0843f686e` |
| dev-02 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `cd5a3c171683` |
| dev-03 | none |  | 2026-12-01 22:00 | 0 | ₹0 | ₹0 |  | 0 | `4d3cc27be161` |
| dev-04 | none | refund_664 | 2026-12-01 20:00 | 0 | ₹0 | ₹0 |  | 0 | `ec42a1e3f080` |
| dev-05 | plugin_670 |  | 2026-12-04 10:00 | 7 | ₹47,915 | ₹47,915 | 2026-12-07 01:54 | 0 | `8067eed1bee9` |
| dev-06 | plugin_670 | refund_664 | 2026-11-21 01:00 | 25 | ₹3,42,627 | ₹3,42,627 | 2026-11-23 15:37 | 0 | `520b389a58c3` |
| dev-07 | late_authorization |  | 2026-11-20 20:00 | 29 | ₹3,50,512 | ₹2,96,990 | 2026-11-22 19:49 | 0 | `19fb4c173b57` |
| dev-08 | late_authorization |  | 2026-12-04 15:00 | 19 | ₹98,224 | ₹59,004 | 2026-12-07 06:47 | 0 | `49e209c707ea` |
| dev-09 | webhook_disabled |  | 2026-11-14 14:00 | 48 | ₹3,09,866 | ₹3,09,866 |  | 1 | `823b57e7e8ef` |
| dev-10 | webhook_disabled |  | 2026-11-26 17:00 | 16 | ₹99,127 | ₹99,127 |  | 0 | `73b490d7fa47` |
| dev-11 | webhook_delayed |  | 2026-11-19 08:00 | 10 | ₹63,454 | ₹0 |  | 0 | `6c3e5f4cdc87` |
| dev-12 | webhook_delayed |  | 2026-12-01 18:00 | 32 | ₹1,69,332 | ₹0 |  | 0 | `bb3ce1d19727` |

Run `node scripts/run-e1-world-report.mjs` to regenerate this report, the fixture and the development keys; add `--check` to verify all three byte for byte.
