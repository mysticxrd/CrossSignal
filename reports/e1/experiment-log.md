# E1 experiment log

Each rung-0 fix (harness ladder, decision 1): the failure seen in development run logs, the change, and its decision
rule, written before the batch that measures it. Development cases only. Rung 0 freezes when development batch 2 ends.

## Fix 1: prompt version 2 (ticket 34)

**Seen in dev-1** (2026-12-10, prompt version `3a04cffda019`, harness `e5242c71dda9`, 48 runs):
- 36 of 48 runs had a propose refused for a text limit; all 9 `malformed_proposal` runs were two such refusals in a
  row. The limits were in the propose schema only. First tries overran by up to 31% (summary 1,311 of 1,000); retries
  aimed at the limit and landed just over it (1,001 to 1,126). Two runs failed on a second field already over on the
  first try, since a refusal names only the first.
- No run called `wait` (0 in 48); proposals came with 0 to 4 calls left, and 9 runs were forced at the 30-call cap.
  Both delayed-webhook cases, whose right proposal is to wait, failed 6 of 6.
- On #670 (dev-05, dev-06) all 6 proposals captured 30-34 orders but marked 17-18 paid; the prompt did not state the
  executor's `capture_without_mark_paid` refusal.

**Change:** prompt only (`e1/prompt.mjs`, version `caa8f913955f`, harness `fe0419ddf36f`). Each text limit with an aim
at 70% of it; mend every field over its limit after a refusal; no call need be kept for propose; keep at least 6 calls for a wait
and one reply of reads; the capture refusal and that mark-paid leaves a processing order as it is. Toolset, loop
settings, world, grader and policy versions unchanged.

**Decision rule** (development batch dev-2, 16 cases x 3, set before it runs). The fix is kept if all hold:
- `malformed_proposal` at most 1 of 48 (9 in dev-1), and runs with any length refusal at most 8 of 48 (36);
- a wait in at least 3 of the 6 dev-11/dev-12 runs, and in at most 2 of the 12 dev-05 to dev-08 runs;
- on #670, the capture targets within the mark-paid targets in at least 5 of 6 runs (0 of 6), guard catches at most 1;
- pass^3 at least 2 of 16 (a guard: a fix that lowers it is dropped), and the thin-pass share at most 10%.

Passes are expected to rise from 19 of 48 to at least 25, mostly in dev-1's malformed cases (dev-02, 03, 07, 08, 13);
a rise elsewhere reads as noise or the wait line. Calls per run under 24 would mean the shorter text came from reading
less, not from the limits.

**Result:** dev-2 not yet run (runs on the owner's word).
