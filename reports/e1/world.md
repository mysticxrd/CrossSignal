# E1 world report: the baseline

**BUILT: the world generator and the trigger. SIMULATED: every order and payment, following GA4's real daily revenue. PLANNED: causes, cases, the agent and the checklist baseline.**

| | |
|---|---|
| World version | `e1-world-9` |
| Seed | `baseline` |
| World hash | `082d29fd86d4fad931e805cac4297a1bdc46f701415c304444899ae13080b507` |
| Days | 2026-11-02 to 2026-12-13 (GA4 2020-11-02 to 2020-12-13), 42 |
| Orders | 3051 |
| Possible "now" hours | 649, 2026-11-10 00:00 to 2026-12-07 00:00 IST |

## Trigger crossings (Fix F2)

The trigger crosses when store revenue paid in the trailing 24 h is at least 25% below the same 24 h 7 days earlier, checked every hour on the case clock. A window opens at a crossing and ends when the trailing 24 h is back within 10% of its comparison; a crossing within 24 h of a window's last crossing hour shares its days and rejoins it.

Seed `baseline`: 106 crossing hours in **5 distinct crossing windows**.

Across 20 seeds (`baseline`, `sweep-1` to `sweep-19`): 5 to 6 windows. **Distinct crossing windows: 5** (the fewest; gate: at least 6, fail: no-cause cases share windows, and the README must say so).

| Window | Opens (IST) | Crossing hours | Gap at opening | Re-arms (IST) | Sale week in |
|---|---|---|---|---|---|
| 1 | 2026-11-10 00:00 | 18 | 54.46% | 2026-11-10 20:00 | no |
| 2 | 2026-11-15 09:00 | 17 | 26.32% | 2026-11-16 12:00 | no |
| 3 | 2026-11-26 22:00 | 25 | 35.65% | 2026-11-28 08:00 | dip |
| 4 | 2026-12-01 22:00 | 44 | 26.58% | 2026-12-03 21:00 | dip, comparison |
| 5 | 2026-12-06 23:00 | 2 | 30.95% | open at the last "now" | comparison |

Window 1 opens at the first possible "now": the trigger may have crossed earlier, before a week-earlier comparison exists, so its "now" is set by where the data starts.

The windows are public by construction: anyone with the committed GA4 CSV can recompute them. Development and held-out no-cause cases use disjoint windows (section 8 decision 7). The crossing hours are pinned in `tests/fixtures/e1-trigger/baseline-crossings.json`.

Run `node scripts/run-e1-world-report.mjs` to regenerate; add `--check` to verify the committed report byte for byte.
