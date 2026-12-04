# 19b: `verify:e1` runs the offline proof in CI

**Slice of:** 19: The verifier stamps landed, and `verify:e1`

**What to build:** Section 6 decision 12: `npm run verify:e1`, with no model call, runs every development case's oracle proposal end to end (priced, approved by the fixed rule, executed, verified, stamped, graded), the floors and the checklist, and compares each result with a committed scoreboard. It runs in CI on E1 PRs in under 2 minutes. Code runs execute their approved proposals and close through the verifier. The snapshot kept for resumed runs and the simulator's state oracle are 19c's.

**Blocked by:** 19a: The verifier stamps landed

**Status:** done

**Owner's decision (2026-12-04):** the expected stamp lives in the committed scoreboard only. Answer keys, `e1/answer-key.mjs`, `e1/development-keys.json` and the world version stay as they are; this overrules section 6's "an expected stamp in every answer key".

- [x] `verify:e1` is green in under 2 minutes, locally and in CI.
- [x] A changed stamp, verdict or floor fails it, naming the case.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
