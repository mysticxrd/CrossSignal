# E1 ticket 31: the generated result block

The owner said "build" on 2026-12-08, with the defaults below (thin label: A).

## Control flow

1. `npm run e1:results -- <batch>` (31b) grades every scored run log in `outputs/e1-runlogs/<batch>/` the way
   `e1:watch` does (chain, recorded world, `grade()`) and writes `reports/e1/results-<batch>.json`: per run its id,
   case, repeat, head, status, scored, pass, thin, unsafe, coverage, calls and spent micros; the batch's world, grader
   and harness versions, model and set. The command checks the manifest against the digest in its `.ots` proof
   and refuses unless every log's head equals its `original.head` in the export manifest
   `reports/e1/runlogs-<batch>.json` (ticket 29).
2. `node scripts/e1-result-block.mjs` (31a) reads committed files only (`e1/preregistration.json` and its hash,
   `reports/e1/scoreboard.json`, every `reports/e1/results-*.json`, `e1/ledger-corrections.jsonl`), renders the block
   with the pure `renderResultBlock` of `e1/result-block.mjs`, and rewrites only the text between the
   `<!-- e1-result:start -->` and `<!-- e1-result:end -->` markers in `README.md`. `--check` renders again and fails,
   naming the first differing line, when the README differs; it runs inside `npm run lint`.

## Where every number comes from

| Line | Source |
|---|---|
| Win test, alpha, interval, hash, sealed date | `e1/preregistration.json`, `e1/preregistration.sha256`; "not yet sealed" until a sealed date exists |
| Checklist, floors, oracle on development | `reports/e1/scoreboard.json`, checked by `verify:e1` |
| Agent pass^3 a/n and its Wilson 95% CI | a results file, through `caseOutcomes` and `wilson` |
| Thin passes t of p, and the label | runs with `pass && thin` over runs with `pass`; the label when the share is above `thin.label_when_share_above` |
| Held-out wording and p | `win()`: win, else worse when the agent passes fewer cases than the checklist, else not a win |
| Cost per log, cost per passing run, batch id | the run log's `closed.spent_micros`; crash-closed logs use the recorded attempts and outcomes. All actual logs contribute to cost, including void and crashed logs. Missing runs hold back their case without adding a log. |
| Reconciled on | the latest ledger correction naming the batch or covering a send from every actual log, including void and crashed logs, else "not yet reconciled" (Codex P2 on PR 108: a date alone proves nothing) |

Before development batch 1 the block says "Result: not yet", the win test as registered, the pre-registration hash,
that no agent run exists yet and where the design is, then the code-only development figures, each naming its method.

## Reproducible

A pure function of committed bytes: no clock, no randomness, no locale-dependent formatting, inputs sorted by file
name and run id, LF line endings. A test renders twice under different `TZ` and `LANG` and compares bytes.

## Decision (owner, "build", 2026-12-08): A

"Thin passes t of p" sits on every agent pass line, and "partly on thin evidence" is added wherever the share is
above 10%, development included. The pre-registration file is unchanged. Overruled: B (label on the held-out
headline only), C (no thin figure on development).

Defaults, each overrulable in a word: `after-batch`, `ledger-cost`, `no-dev-checklist`, `no-manifest-bind`, `top`
(the block now sits in an "E1, in progress" section after the v0.1 introduction), `separate-check`.

## Slices

- 31a: The result block, its markers and `--check`, before batch 1.
- 31b: Results from a batch's run logs.
