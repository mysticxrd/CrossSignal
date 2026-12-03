# 13b: The checklist report

**Slice of:** 13: The checklist baseline and the floors

**What to build:** `node scripts/run-e1-checklist.mjs` runs the checklist and the three floors on the 16 development cases through `codeRun` and writes `reports/e1/checklist.md`: per method, each case's cause, decoy, verdict, the grader's reasons, the checklist rule that fired and the calls it made; each method's passes; the gate 4 line; and the checklist's `CHANGES` log. `--check` compares without writing. The world report's "PLANNED: the checklist baseline" line becomes BUILT.

**Blocked by:** 13a: The checklist and the floors run through the agent's loop

**Status:** ready-for-agent

- [ ] The report's figures come from the graded runs, and `--check` passes on a fresh run.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
