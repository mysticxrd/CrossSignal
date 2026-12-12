# 01: Call rows and the outlier report

**Design:** `.scratch/e1-mistake-types/spec.md`

**What to build:** `node scripts/e1-calls.mjs [dirs...]` reads saved run logs, judge files and probe responses and
prints one report: files read against files found, skipped lines, per-component counts, and every flagged call or run
(cut_off, near_cap, above_median, forced_at_call_cap, calls_above_median, no_answer). It sends nothing and writes nothing.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Fixture run logs and a judge file give the expected rows and flags (tests/e1-calls.test.mjs).
- [x] A test pins the bytes of a judge request and shows `sendE1` sends `JSON.stringify(body)` unchanged.
- [x] On judge-probe-2026-12-12-01 the report flags 4/4 cuts, 8/8 contradicted_cause, 0/8 acted_already (in the PR). Missed: 1/8 acted_already flagged (h14, a real outlier); kept as a miss.
- [x] On dev-1 and dev-2 it flags the 14 agent cut-offs counted by hand (in the PR).
