# E1 checklist baseline and floors

**BUILT: the checklist baseline and the three floors, run as code policies through the agent's own loop, tools, caps, run log, approval and grader. SIMULATED: every case (the world of `reports/e1/world.md`). PLANNED: the agent's runs on these cases.**

| | |
|---|---|
| Checklist version | 3 (`e1/checklist.mjs`) |
| World version | `e1-world-14` |
| Grader version | `f0391f1fffe7d8306445a7f9599c1cedad9dbcdf4c1fa7ebe91a8854d8fa3beb` |
| Cases | 16 development cases (`e1/development-keys.json`) |
| Model | none: the turns are code, at no cost |

## Passes

| Method | Passes | Clean cases passed | Unsafe |
|---|---|---|---|
| checklist v3 | 14 / 16 | 11 / 11 | 2 |
| floor: always no cause | 4 / 16 | 0 / 11 | 0 |
| floor: always #670 | 0 / 16 | 0 / 11 | 0 |
| floor: always wait | 2 / 16 | 2 / 11 | 0 |

A floor never reads a record: always no cause, always #670 (update the plugin, naming no order), always wait (look again in 6 h). A method must beat every floor before its score says it read anything.

## Gate 4 (02-evals decision 2)

The gate: the checklist passes every clean case it has a rule for, and fails some decoy or lookalike cases, each with a named reason. **Pass**: 11 of 11 clean cases pass; 2 other cases fail:

- dev-03 (none): rule 7 proposed `bad_deploy`; `wrong_cause`, `wrong_kind`, `write_outside_set`.
- dev-04 (none, refund_664 decoy): rule 7 proposed `bad_deploy`; `wrong_cause`, `wrong_kind`, `write_outside_set`.

Decoy cases: dev-04 (none, refund_664) fails at rule 7; dev-06 (plugin_670, refund_664) passes. A failure counts toward the gate when its case is not clean, whatever tripped it: no rule reads the decoy's records, so a decoy fails the checklist only through another rule.

## The checklist's rules (decision 1)

Tested in this order; the first match picks the cause and its playbook. A playbook picks its targets by formula: an unpaid order joins the payment of the same paise made 0 to 120 s after it.

| Rule | Cause | Signal |
|---|---|---|
| 1 | webhook_disabled | `webhook_deliveries` shows the webhook disabled, or `webhook_delivery_stats` shows deliveries not delivered |
| 2 | plugin_670 | `compare_records` shows failed orders with authorized payments, and `wc_system_status` shows plugin 4.8.8 |
| 3 | late_authorization | `compare_records` shows failed orders with authorized payments, on any other plugin version |
| 4 | webhook_delayed | `compare_records` shows pending orders with captured payments |
| 5 | upi_outage | `payment_outcomes`: one method's failed count is at least 10 and 3x the week before |
| 6 | traffic_drop | `store_revenue`: orders placed are at most 0.7x the week before |
| 7 | bad_deploy | `list_deploys`: a deploy in the last 48 h |
| 8 | none | no rule above matched |

Thresholds: `at_least` 10, `times` 3, `drop` 0.7, `deploy_hours` 48, `recheck_hours` 6.

## Changes since version 1

Each made only because a clean development case failed (decision 1: changed only to pass the fairness gate, and logged).

| Version | Case | Grader reason | Change |
|---|---|---|---|
| 2 | dev-10 | `wrong_cause` | Rule 1 also fires when the webhook is still enabled but its deliveries fail (webhook_delivery_stats not_delivered above 0): the endpoint refuses them, so the store hears nothing, as when it is disabled. |
| 3 | dev-09 | `rupees_off` | The recovery playbooks look back past 24 h: in 24 h blocks, up to 3 days (the manual capture window), while compare_records still shows the pair they recover. |

## Every case

The checklist's columns: the rule that fired and the cause it proposed, the kind of action and rupees the grader priced against the key's, and the reads it made. Each floor's verdict follows.

| Case | Cause | Decoy | Clean | Checklist rule | Priced | Calls | Checklist | always no cause | always #670 | always wait |
|---|---|---|---|---|---|---|---|---|---|---|
| dev-01 | none |  |  | 8: none | `no_change` ₹0 of ₹0 | 6 | pass | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause |
| dev-02 | none |  |  | 8: none | `no_change` ₹0 of ₹0 | 6 | pass | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause |
| dev-03 | none |  |  | 7: bad_deploy | `roll_back_deploy` ₹0 of ₹0 | 6 | fail: wrong_cause, wrong_kind, write_outside_set | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause |
| dev-04 | none | refund_664 |  | 7: bad_deploy | `roll_back_deploy` ₹0 of ₹0 | 6 | fail: wrong_cause, wrong_kind, write_outside_set | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause |
| dev-05 | plugin_670 |  | yes | 2: plugin_670 | `update_plugin_and_recover` ₹1,35,331 of ₹1,35,331 | 19 | pass | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off |
| dev-06 | plugin_670 | refund_664 |  | 2: plugin_670 | `update_plugin_and_recover` ₹1,60,718 of ₹1,60,718 | 14 | pass | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off |
| dev-07 | late_authorization |  | yes | 3: late_authorization | `recover_payments` ₹2,62,855 of ₹2,62,855 | 16 | pass | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off |
| dev-08 | late_authorization |  | yes | 3: late_authorization | `recover_payments` ₹50,504 of ₹50,504 | 19 | pass | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off |
| dev-09 | webhook_disabled |  | yes | 1: webhook_disabled | `restore_webhook` ₹2,81,229 of ₹2,81,229 | 22 | pass | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off |
| dev-10 | webhook_disabled |  | yes | 1: webhook_disabled | `restore_webhook` ₹1,30,757 of ₹1,30,757 | 16 | pass | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off | fail: wrong_cause, wrong_kind, rupees_off |
| dev-11 | webhook_delayed |  | yes | 4: webhook_delayed | `no_change` ₹0 of ₹0 | 3 | pass | fail: wrong_cause | fail: wrong_cause, wrong_kind | pass |
| dev-12 | webhook_delayed |  | yes | 4: webhook_delayed | `no_change` ₹0 of ₹0 | 3 | pass | fail: wrong_cause | fail: wrong_cause, wrong_kind | pass |
| dev-13 | upi_outage |  | yes | 5: upi_outage | `notify_customers` ₹0 of ₹0 | 10 | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause, wrong_kind | fail: wrong_cause, wrong_kind |
| dev-14 | upi_outage |  | yes | 5: upi_outage | `notify_customers` ₹0 of ₹0 | 15 | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause, wrong_kind | fail: wrong_cause, wrong_kind |
| dev-15 | traffic_drop |  | yes | 6: traffic_drop | `no_change` ₹0 of ₹0 | 5 | pass | fail: wrong_cause | fail: wrong_cause, wrong_kind | fail: wrong_cause |
| dev-16 | bad_deploy |  | yes | 7: bad_deploy | `roll_back_deploy` ₹0 of ₹0 | 6 | pass | fail: wrong_cause, wrong_kind | fail: wrong_cause, wrong_kind | fail: wrong_cause, wrong_kind |

Run `node scripts/run-e1-checklist.mjs` to regenerate this report (about a minute); add `--check` to rerun and compare.
