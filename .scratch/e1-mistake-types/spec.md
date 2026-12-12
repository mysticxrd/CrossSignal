# E1 mistake types: notice a known mistake wherever it happens

Owner's decision (2026-12-12, "build"): the outlier rule is B + A (share of the call's own cap as the main signal,
three times the component's median for one odd call; every cut-off flagged). Report only, no CI alarm; the list in
`docs/`; read the saved records, no new writer in `sendE1`.

## Principle

A mistake type is a pattern, not one bug. Detect it everywhere with one signal; fix it per place, and test each fix
in its place. The stopping rule (commit 121c532) ended the investigator's open pages (3 → 0 of 15) but cut the score
from 51 to 46; ticket 46's draft 2 stopping rule moved the judge's cut-offs only from 4 to 3 of 16.

## Where the measurement sits

`sendE1` (e1/provider.mjs) is the one path to the model. The agent loop and the summary shortener call it through
`transmit` (e1/loop.mjs), the judge from `judgeOnce` (e1/judge.mjs), the probe from e1/probe.mjs. Every answered
call is already kept whole: the run log's `send_outcome.response`, the judge file's `raw` and `usage`, the probe's
`*.response.json`. So nothing new is written at send time. `e1/calls.mjs` reads those records into one row per call;
`scripts/e1-calls.mjs` prints the report. order-recovery (order-recovery/provider.mjs) and the v0.1 investigator
(Gemini, B01 runner) have their own transports and are outside the report.

Per call: source, run id, component (`agent`, `shorten`, `judge:<question>`, `probe`), finish reason, output and
reasoning tokens, the cap. Per run: counted calls against the call cap, and whether a send was forced at the cap.

## Flags

- `cut_off`: finish reason `length`.
- `near_cap`: output tokens at least half the call's cap.
- `above_median`: reasoning tokens over three times the component's median (at least 5 answered calls).
- `forced_at_call_cap`: a run whose proposal was forced because no calls were left.
- `calls_above_median`: counted calls over three times the median run's.
- `no_answer`: a send with no saved answer (listed, not an outlier).

Calls use "forced at the cap" rather than half the cap: dev-1's median run makes 16 of its 30 calls, so half the cap
would flag most runs.

## Slices

1. Call rows and the outlier report (`e1/calls.mjs`, `scripts/e1-calls.mjs`), with the judge request-bytes pin.
2. The mistake-type list (`docs/mistake-types.md`, "mistake type" in GLOSSARY.md), checked by a test.
3. Saved cases: one stub-provider test per fixed place, linked from the list.

## Proof bars (set before running)

- judge-probe-2026-12-12-01: 4 of 4 cuts and 8 of 8 `contradicted_cause` calls flagged, 0 of 8 `acted_already`.
- dev-1 and dev-2 run logs: the 14 agent cut-offs counted by hand (4 + 10) flagged, counted by distinct (run, send).
- Every file found is read or named as not a call record; every skipped line is listed.

Follow-ups, not in scope: a prompt checklist script; a "where else?" step in /retro (weekly workflow PR).
