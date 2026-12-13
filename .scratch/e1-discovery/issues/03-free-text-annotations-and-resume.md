# 03: Free-text annotations and resume

**What to build:** Save the independent decision and observation, then inspect the trace and note the first observable problem and its impact. Resume without losing work.

**Blocked by:** 02

**Status:** done

- [x] Tests cover duplicate submissions, corrections, interrupted writes, changed heads and restart. The first impression survives every correction.
- [x] The owner can inspect no-proposal traces without giving a decision label. No suggestions or mandatory category appear.
- [x] The batch comparison opens only after independent review and keeps the initial decision separate from execution and the 48-hour watch.

From the home checkout, run `node scripts/e1-discovery.mjs dev-2 --review` and open the printed URL.
Repeat the command to resume. Notes stay in `outputs/e1-discovery/dev-2.sqlite` in that checkout.
Save your assessment before reading the tool calls. Save trace notes for each run, including runs
without a proposal. After the last save, choose **Compare outcomes** to open the comparison.

The dev-2 comparison uses local historical grades from `outputs/e1-discovery/dev-2.grades.json`
when the file digest and exact run match. These came from offline replay at 446ce5c, before
ticket 39 changed the tool refusal text. Without a match the reader checks the current replay
and labels any exclusions. Neither path changes the benchmark.
