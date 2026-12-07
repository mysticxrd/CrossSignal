# 22c: The confusion table

**Slice of:** 22: Watch, realised rupees and the confusion table

**What to build:** Section 6 decision 1's table: one row per scored run, pass (the grader on the run log and its key) against the stamp's fixed (resolved, uncertain, reopened, not run), with agreement (pass and resolved, fail and reopened, over runs the watch decided), false reassurance (fail and resolved), false alarm (pass and reopened), the uncertain share, and the runs whose realised rupees fall short of their price (`pricing_vs_execution`). A pure function, a CLI over a batch folder, and `reports/e1/watch.md` from the runs `verify:e1` makes. Adding fixed and realised to the scoreboard's rows (pass, landed and grader version unchanged) waits for the owner's word; without it, `separate-report` checks only `reports/e1/watch.md`.

**Blocked by:** 22b: Realised rupees and their gap

**Status:** ready-for-agent

- [ ] Every count is recomputed from the run logs and keys, and the report is checked in CI.
- [ ] A new GLOSSARY line: confusion table.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
