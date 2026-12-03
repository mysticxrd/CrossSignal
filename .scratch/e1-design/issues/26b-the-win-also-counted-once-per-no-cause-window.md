# 26b: The win, also counted once per no-cause window

**Slice of:** 26: Statistics and the pre-registration file

**What to build:** The win bar (02-evals decision 7; spec section 8) as a function of graded verdicts: a case passes when every scored run of it passes (pass^3 for the agent); one-sided exact McNemar p < 0.05 against the checklist, the Wilson 95% lower bound above every floor's pass rate, and no more cases with an unsafe run than the checklist. The same bar again with no-cause cases counted once per crossing window (Fix F2, F10): each window's no-cause cases become one unit, for every method alike. Tests run it on the committed development keys and the checklist's and floors' graded verdicts, computing every figure from those records.

**Blocked by:** 26a: The four tests with known answers

**Status:** ready-for-agent

- [ ] The win and its clustered check, each from verdicts, never from literals.
- [ ] A window unit's rule (how its cases' passes and unsafe runs combine) is stated in the PR's Decision section.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
