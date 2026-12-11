# 39-41: The harness shortens an over-length summary

Owner, 2026-12-11: "build" on this design, with the fallback (refuse as today) as recommended.

## What dev-2 showed

- 7 of 48 runs ended `malformed_proposal`; 28 of 48 had a length refusal on propose; every malformed run had a
  `summary` refusal (limit 1,000). The model can't count characters: first tries overran by up to 57% (dev-14 r2,
  1,570), retries landed 1-24% over.
- A refused propose is not a counted call (`e1/loop.mjs` countCalls, `counted: false`); it costs a full send, the run's
  largest, and one of 2 attempts.
- `ruleError` returns the first broken rule, texts first, so a summary refusal hides later ones. dev-03 r3 (a past
  `recheck_at`) and dev-16 r3 (an order both asked about and targeted) had their second error on the first try already.
- Of the 7, a shortener alone fixes 5 (dev-08 r3, 11 r3, 13 r2, 14 r2 on the first try; dev-10 r2 on its second);
  listing every failing field covers dev-03 r3 and dev-16 r3.

## Control flow

1. The model calls propose alone; `call_intent` keeps its own arguments.
2. `proposeProblems(args, now)` returns every rule the arguments break, each with field, rule and overshoot.
3. When the only problem is `summary` over its limit, `shortenSummary` sends that text alone to the batch's model,
   reserved in the shared ledger like every send (`send_intent` with `purpose: 'shorten_summary'`). Code accepts a
   reply of at most 1,000 characters, not empty, adding no number or record id the original lacked; otherwise the
   next try is told its length. The loop ends at an accepted reply or at 3 tries.
4. Accepted: propose runs on the rewritten arguments; the `proposal` event carries `summary_shortened` (original and
   final length, tries, dropped tokens). No `proposal_retry`; the attempt count does not move.
5. Not accepted after 3 tries, or any other problem: today's path, with a refusal that lists every failing field and
   its overshoot.

## Decisions (overrule in a word)

- Fallback after 3 failed tries: refuse as today (built). Overrules: `cut` (last full sentence), `hard-cut`.
- Same model as the batch (DeepSeek V4.1 Flash); prompt frozen in `e1/shorten.mjs`, hashed into `LOOP_SETTINGS`.
  Overrule: `code-only`.
- Target 800 (80%) in the request; code accepts up to 1,000. Overrule: `target-1000`.
- Provider trouble on a shortener send voids the run like any send. Overrule: `failed-try`.
- Summary only; other fields get the listing refusal. Overrule: `all-text`.
- Old logs replay as `harness_changed`; byte-for-byte replay of dev-2 is at tag `e1-harness-e143dcbebf99` (446ce5c).
  Overrule: `registry` (keep old toolsets and loop settings in code).
- Rejected: (a) code-only sentence cut, (b) a free `check_proposal` tool, (c) raising the limit.

## On the harness ladder

Rung 0 froze when dev-2 ended (`10-harness-ladder.md`, decision 11), so 39 and 40 are not a rung-0 fix: together they
are candidate A, batch 3's one harness change ("the proposal repair"), judged by the KEEP rule (passes no lower than
dev-2's 23 of 48) with `malformed_proposal` as its hypothesis metric. 39 alone measured first would split the
candidate into two rungs; it ships with 40 before batch 3 runs. The agent prompt's line "A refusal names only the
first field that breaks a rule" is now out of date but stays: editing it would be a second change in the rung, and
its advice (mend every field) still holds. Overrules: `fix` (fold into rung 0), `two-rungs`, `prompt-line`.

## Slices (one PR each, from origin/main)

| # | Ticket | Versions that move |
|---|---|---|
| 39 | A refused proposal lists every failing field | toolset, harness |
| 40 | An over-length summary is shortened by up to three measured calls | loop, harness |
| 41 | Results count shortened and fallback proposals | none (report only) |

Linear: 40 needs 39's `proposeProblems`; 41 needs 40's events. This goes before the stuck-orders tool (dev-09) and
the visible retry queue (dev-11/12): a malformed run hides whether either of those worked.

## Proof bars for dev-3, set before it runs

- `malformed_proposal` at most 1 of 48, and no malformed run whose refusals were all text length. Other cause: fewer
  runs reaching propose; reported as malformed over runs that tried propose at least once.
- Every accepted shortening at most 1,000 characters and adding no number or id (code-checked); `shorten_fallback` at
  most 1 of all shortenings; dropped tokens reported. Other cause: the model writing short itself; first-try summary
  lengths compared with dev-2's (prompt unchanged, so they should match).
- Calls per run near dev-2's 28.7, thin passes at most 10%: rescued passes read as much as outright ones.
- Cost per run falls; shortener spend reported apart.
