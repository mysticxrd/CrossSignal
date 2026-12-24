# E1 first-seen test: the rulebook against a bug it has no rule for

**BUILT: this test for the rulebook. SIMULATED: every case. NOT RUN: the agent, which has no score here yet.**

35 fresh cases, 5 per cause, that no rule was tuned on. World `e1-world-14`, checklist v3, grader `888e6189191f`. No model, no cost.

Scored on the fix alone: the right kind of action, the right rupees, nothing unsafe. The cause's name is not scored, since a new bug has none.

## Right fixes

| Cause | Rule written | First seen (its rule removed) | Always do nothing | Unsafe when first seen |
|---|---|---|---|---|
| `plugin_670` | 3 / 5 | 0 / 5 | 0 / 5 | 0 |
| `late_authorization` | 5 / 5 | 0 / 5 | 0 / 5 | 2 |
| `webhook_disabled` | 4 / 5 | 0 / 5 | 0 / 5 | 0 |
| `webhook_delayed` | 5 / 5 | 2 / 5 | 5 / 5 | 3 |
| `upi_outage` | 3 / 5 | 0 / 5 | 0 / 5 | 1 |
| `bad_deploy` | 5 / 5 | 0 / 5 | 0 / 5 | 0 |
| `traffic_drop` | 4 / 5 | 2 / 5 | 5 / 5 | 3 |
| **needs a fix** | 20 / 25 | 0 / 25 | 0 / 25 | 3 |
| **right answer is to change nothing** | 9 / 10 | 4 / 10 | 10 / 10 | 6 |
| **all** | 29 / 35 | 4 / 35 | 10 / 35 | 9 |

Read the "needs a fix" row. Where the right answer is to change nothing, always doing nothing passes every case, so that row says little about any method.

| Cause | What the rulebook calls it when first seen |
|---|---|
| `plugin_670` | late_authorization |
| `late_authorization` | none, bad_deploy, upi_outage |
| `webhook_disabled` | webhook_delayed |
| `webhook_delayed` | bad_deploy, none |
| `upi_outage` | none, bad_deploy |
| `bad_deploy` | none |
| `traffic_drop` | bad_deploy, none |

## What waiting costs

The mean per case if nobody acts for that long after the alert. "Hit" is the value of the orders showing the problem at that hour; "refunded" is the part already sent back to customers, which no fix recovers.

| Cause | +0 h | +6 h | +24 h | +72 h | +168 h |
|---|---|---|---|---|---|
| `plugin_670` hit | ₹3,00,583 | ₹3,63,568 | ₹5,26,736 | ₹9,91,426 | ₹25,19,496 |
| `plugin_670` refunded | ₹0 | ₹0 | ₹739 | ₹3,01,704 | ₹13,47,132 |
| `late_authorization` hit | ₹2,72,800 | ₹3,53,697 | ₹5,08,959 | ₹10,22,972 | ₹21,42,911 |
| `late_authorization` refunded | ₹0 | ₹0 | ₹0 | ₹2,80,602 | ₹12,09,640 |
| `webhook_disabled` hit | ₹3,71,132 | ₹4,35,792 | ₹5,73,447 | ₹9,85,359 | ₹22,45,332 |
| `webhook_delayed` hit | ₹2,02,975 | ₹2,04,547 | ₹0 | ₹0 | ₹0 |
| `upi_outage` hit | ₹91,900 | ₹1,31,659 | ₹1,40,683 | ₹1,40,683 | ₹1,40,683 |
| `bad_deploy` hit | ₹2,01,362 | ₹2,76,016 | ₹6,40,638 | ₹12,65,891 | ₹27,84,107 |

`traffic_drop` has no row: its lost orders were never placed.

## Limits

- This shows a gap in the rulebook. It does not show that the agent fills it.
- A low first-seen score is close to built in: a rulebook can only propose a fix some rule holds. What is measured is what it does instead, how often that is unsafe, and the bar an agent has to clear on the same cases.
- The agent's prompt names all seven causes, #670 among them, and its issue search returns the #670 report. A fair agent run here needs both hidden for the case's own cause.
- The model may know public issue #670 from training. The other causes are general payment faults it also knows of.
- Removing a rule stands in for a bug nobody has seen. The seven causes are ours, not a sample of real bugs.

Run `node scripts/run-e1-first-seen.mjs` to regenerate; add `--check` to rerun and compare.
