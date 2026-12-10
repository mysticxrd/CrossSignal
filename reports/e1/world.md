# E1 world report: the baseline

**BUILT: the world generator, the trigger, the causes and decoy the cases below inject, their answer keys, and the checklist baseline. SIMULATED: every order and payment, following GA4's real daily revenue. PLANNED: the agent. The checklist baseline's results are in `reports/e1/checklist.md`.**

| | |
|---|---|
| World version | `e1-world-14` |
| Seed | `baseline` |
| World hash | `7bd331f369b8e179fa964d16bc4fdce373ce46ea016e1725614dba0e22fed159` |
| Days | 2026-11-02 to 2026-12-13 (GA4 2020-11-02 to 2020-12-13), 42 |
| Orders | 3297: 3051 paid, 246 failed at payment |
| Possible "now" hours | 649, 2026-11-10 00:00 to 2026-12-07 00:00 IST |

## Trigger crossings (Fix F2)

The trigger crosses when store revenue paid in the trailing 24 h is at least 25% below the same 24 h 7 days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within 10% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.

Seed `baseline`: 105 crossing hours in **5 distinct crossing windows**.

Across 20 seeds (`baseline`, `sweep-1` to `sweep-19`): 5 windows. **Distinct crossing windows: 5** (the fewest; gate: at least 6, fail).

**No-cause cases share windows** (Fix F10, the owner's choice): development no-cause cases freeze "now" in windows 1 and 4, held-out ones in windows 2, 3, 5, and the clustered check (ticket 26) counts each window once.

| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in | No-cause set |
|---|---|---|---|---|---|---|
| 1 | 2026-11-10 00:00 | 21 | 54.46% | 2026-11-10 23:00 | no | development |
| 2 | 2026-11-15 20:00 | 21 | 28.66% | 2026-11-16 18:00 | no | held-out |
| 3 | 2026-11-26 23:00 | 13 | 29.59% | 2026-11-27 17:00 | dip | held-out |
| 4 | 2026-12-01 21:00 | 45 | 29.36% | 2026-12-03 22:00 | dip, comparison | development |
| 5 | 2026-12-06 20:00 | 5 | 25.13% | open at the last "now" | comparison | held-out |

Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.

The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7), each inside the spans of its set in `e1/development.mjs`. The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.

## Development cases (ticket 06)

16 cases. Each case's starts are drawn from its id; a draw that fails the counterfactual check (no cause, no dip; no decoy, the same dip) or has no answer key is rejected and the next one drawn, and the rejected count is shown. Each key is written by code from the injection and the frozen "now", and its SHA-256 is committed in `e1/development-keys.json`. Affected orders are those whose symptom shows by "now"; recoverable ones can still be put right then; the deadline is the earliest automatic refund among them.

| Case | Cause | Decoy | "Now" (IST) | Affected orders | Impact | Recoverable | Deadline (IST) | Rejected draws | Key SHA-256 |
|---|---|---|---|---|---|---|---|---|---|
| dev-01 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `833c4e9aa9ff` |
| dev-02 | none |  | 2026-11-10 00:00 | 0 | ₹0 | ₹0 |  | 0 | `cd1afde1acb3` |
| dev-03 | none |  | 2026-12-01 20:00 | 0 | ₹0 | ₹0 |  | 0 | `9a7362b83cec` |
| dev-04 | none | refund_664 | 2026-12-01 21:00 | 0 | ₹0 | ₹0 |  | 0 | `59b5768baeec` |
| dev-05 | plugin_670 |  | 2026-12-04 14:00 | 17 | ₹1,35,331 | ₹1,35,331 | 2026-12-07 00:04 | 0 | `66cfe65f9e82` |
| dev-06 | plugin_670 | refund_664 | 2026-11-21 14:00 | 18 | ₹1,60,718 | ₹1,60,718 | 2026-11-23 17:11 | 0 | `fbbb038ddd2f` |
| dev-07 | late_authorization |  | 2026-11-20 18:00 | 32 | ₹3,42,500 | ₹2,62,855 | 2026-11-22 19:10 | 0 | `dfc57efa2dca` |
| dev-08 | late_authorization |  | 2026-12-04 14:00 | 17 | ₹77,680 | ₹50,504 | 2026-12-07 05:28 | 0 | `9fd91a3eac1f` |
| dev-09 | webhook_disabled |  | 2026-11-14 19:00 | 43 | ₹2,81,229 | ₹2,81,229 |  | 1 | `7ccdd1971e2a` |
| dev-10 | webhook_disabled |  | 2026-11-26 21:00 | 19 | ₹1,30,757 | ₹1,30,757 |  | 0 | `99c7d6e60d70` |
| dev-11 | webhook_delayed |  | 2026-11-18 22:00 | 17 | ₹1,22,592 | ₹0 |  | 0 | `51acad210568` |
| dev-12 | webhook_delayed |  | 2026-12-01 18:00 | 34 | ₹1,68,680 | ₹0 |  | 0 | `9287e54b7c07` |
| dev-13 | upi_outage |  | 2026-11-21 23:00 | 19 | ₹1,98,855 | ₹0 |  | 0 | `f27accd8926f` |
| dev-14 | upi_outage |  | 2026-11-29 11:00 | 28 | ₹2,08,272 | ₹0 |  | 0 | `3083a0f0fa42` |
| dev-15 | traffic_drop |  | 2026-11-24 17:00 | 0 | ₹0 | ₹0 |  | 0 | `81469e9e997f` |
| dev-16 | bad_deploy |  | 2026-11-18 00:00 | 52 | ₹2,84,458 | ₹0 |  | 0 | `a6a2d995ea6e` |

Run `node scripts/run-e1-world-report.mjs` to regenerate this report, the fixture and the development keys; add `--check` to verify all three byte for byte.
