# 35-38: Three batch-1 fixes before development batch 2

Owner, 2026-12-10: "we have to fix these" (dev-09's rupees, the #670 rollback, HTTP 529 voids), then "build 35, 36 and 37 in parallel". Rung 0 freezes when dev-2 ends (harness ladder, decision 1), so every change that moves the harness lands before dev-2.

## What batch 1 showed

- **dev-09 (webhook_disabled), rupees_off 3 of 3.** The webhook went off 43.8 h before the alert. Every run listed orders only for the alert's 24 hours (`wc_list_orders` after 2026-11-13T19:00), found the 22 stuck orders there, all right, and never saw the 21 older ones (10505-10565). The prompt says what the alert measures, not that a cause may predate it.
- **#670 rollback (dev-05, dev-06).** Every run also rolled back the deploy that installed plugin 4.8.8. Issue #670 is titled "[4.8.8] Payment Action Authorize: the webhook cron marks orders Failed although the payment is authorized", so undoing that update stops the defect. Three places refuse it: the world's one fix per cause (`e1/case.mjs` FIXES), the simulator's `not_modelled` (`e1/simulator.mjs` rollback_deploy), and the grader (capture + mark-paid + rollback has no kind, so `mixed` and `wrong_kind`; the deploy is not a key deploy, so `write_outside_set`). Accepting it does not make dev-05/06 pass: their captures (30-34) outran their mark-paids (17-18), `wrong_capture`, which prompt v2 targets.
- **HTTP 529.** Two runs voided on Nebius 529 "System is overloaded"; the retry list is 429/500/503/504 (`e1/provider.mjs`, `order-recovery/provider.mjs`, `AGENTS.md`).

## Slices (one PR each, from origin/main)

| # | Ticket | Versions that move |
|---|---|---|
| 35 | Retry Nebius 529 like 503 | none (the provider is outside the harness) |
| 36 | Prompt v3: the alert does not date the cause | prompt, harness |
| 37 | The world can roll back the #670 plugin update | none (a case with no fix keeps its hash) |
| 38 | The key and grader accept the rollback | toolset (pricing.mjs), harness, grader |

35, 36 and 37 touch disjoint files and build in parallel; 38 waits for 37. dev-2 runs after all four, on the owner's word, and measures prompt v2 and v3 together.

## Decisions (overrule in a word)

- #670: the rollback of the 4.8.8 deploy counts as equal to `update_plugin`, under its own kind `roll_back_and_recover`. Overrules: `lesser`, `no-rollback`.
- dev-09: one neutral line about the alert. Overrules: `accept` (measure only), `helper` (a stuck-orders tool, a toolset change).
- 529 in both providers. Overrule: `e1-only`.

## Proof bars, set before building

- 35: a 529 then a 200 ends `proposed`; three 529s void the run `provider_unavailable`, each attempt's reservation held as for 503.
- 36: prompt, leak and banned-word tests pass; the dev-1 replay statuses stay as they were (42 reproduced, 2 unreproducible, 6 at guard_catch).
- 37: on each #670 development case, a rollback of the 4.8.8 deploy at time t restores exactly the orders `update_plugin` at t restores; a rollback of any other deploy stays `not_modelled`; `verify:e1` matches the scoreboard unchanged.
- 38: offline regrade of dev-1: dev-05/06 lose `wrong_kind` and `write_outside_set` and keep `wrong_capture`; the other 42 verdicts are byte-identical; the scoreboard (oracle 16/16, checklist 14/16) unchanged.
- dev-2 adds: on dev-09, the mark-paid targets cover at least 90% of the key's recoverable orders in at least 2 of 3 runs (0 of 3 in dev-1), each with an order read older than the cause's start; dev-10, whose cause sits inside the alert's 24 hours, is the control and must stay at 2 of 3 or better. Pooled, dev-09 could pass on 1 of 3. Its other cause is chance; the count of order reads with windows over 24 hours tells them apart.
