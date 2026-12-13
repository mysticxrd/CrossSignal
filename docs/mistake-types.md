# Mistake types

A mistake type is one pattern of model failure, named so it is looked for in every place (GLOSSARY.md). Each is spotted
everywhere by the checks in `node scripts/e1-calls.mjs`, which reads saved run logs and judge files and changes
nothing. Each is fixed one place at a time, and each fix is tested where it lives: the investigator's blanket stopping
rule (commit 121c532) ended its open pages (3 to 0 of 15) but cut its score from 51 to 46, so a type's fix never
spreads to a place it was not measured in.

Every entry is seeded from a real case. Each place names its evidence (run ids, a batch, a PR or a commit), its fix
and the fix's kind: `prompt` (re-checked only by the report over the next development batch), `code` (re-checked
offline by a saved case, ticket 03 of e1-mistake-types), or `open`. `tests/e1-mistake-types.test.mjs` holds this file
to that shape.

## No stopping point

- **What the model does:** told to look through the evidence and never told when it has looked enough, it works
  through every record until a cap ends the turn. The answer it would have given was often already right.
- **Check:** `cut_off`, `near_cap`, `forced_at_call_cap`

| Place | Seen in | Fix | Kind |
|---|---|---|---|
| Judge, `contradicted_cause` | judge-probe-2026-12-12-01: 4 of 16 calls cut at 16,384 tokens, all on this question, 8 of 8 over half the cap; judge-probe-2026-12-12-02 after a stopping rule: 3 of 16 cut | Ticket 46 draft 3: leave "already done" claims to the other judge; cap 32,768. In flight | open |
| v0.1 investigator, paging | B01, PR 17: refusals 11 to 3 of 15 runs, runs reading everything 8 to 12 of 15 | Cursor paging (PR 17). A blanket stopping rule (121c532) was rejected: score 51 to 46 | code |
| E1 agent | dev-1 and dev-2: 14 sends cut at 8,192 tokens, nearly all reasoning, 12 with no tool call (dev-05, dev-06, dev-10, dev-11, dev-12, dev-15); 9 runs in dev-1 and 13 in dev-2 forced to propose at the 30-call cap | None yet: what those sends reasoned about is not read | open |

## A rule the model can't see

- **What the model does:** it breaks a rule that code enforces and the prompt never states, and learns of it only
  from a refusal after acting.
- **Check:** `repeated_refusal`

| Place | Seen in | Fix | Kind |
|---|---|---|---|
| Propose text limits | dev-1: 36 of 48 runs had a propose refused for a text limit; the limits were in the tool schema only. The report: `propose (summary): The field is too long` in 33 of 50 dev-1 logs | Prompt version 2 states the limits (ticket 34, PR 129). dev-2 still 28 of 48: what remained is the next type | prompt |
| Capture without mark-paid | dev-1: all 6 #670 proposals (dev-05, dev-06) captured 30-34 orders and marked 17-18 paid; the executor's refusal was not in the prompt. Found by the grader (`wrong_capture`), not by a refusal | Prompt version 2 names the rule (ticket 34, PR 129); the executor refuses `capture_without_mark_paid` (PR 128) | code |

## Aims at a limit and lands over it

- **What the model does:** it knows the limit and still misses it, by a little, again on retry. Models can't count
  characters, so telling them again does not help.
- **Check:** `refused_twice_in_a_row`

| Place | Seen in | Fix | Kind |
|---|---|---|---|
| Proposal summary | dev-1: retries landed 1,001-1,126 against 1,000; dev-2, with the limit in the prompt: 7 of 48 runs `malformed_proposal`, each with a summary over it. The report: the same summary refused twice in a row in 6 dev-1 runs and 5 dev-2 runs, one of them first refused in a bundle with another field | The summary shortener (tickets 39-41, PRs 140, 144, 148): code accepts a shortened summary only at 1,000 characters or fewer with no new number or id | code |

## Flagged, not yet a type

Repeated by the report on dev-1 and dev-2 and not yet read, so not an entry: `wc_list_orders` refused for a cursor not
issued for its arguments in 3 dev-1 runs, and `fetch_all_payments` in 3 dev-2 runs. An entry needs its runs read and a
second place.
