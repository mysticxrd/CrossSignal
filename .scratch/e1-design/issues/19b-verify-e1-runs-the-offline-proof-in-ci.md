# 19b: `verify:e1` runs the offline proof in CI

**Slice of:** 19: The verifier stamps landed, and `verify:e1`

**What to build:** Section 6 decision 12: `npm run verify:e1`, with no model call, runs every development case's oracle proposal end to end (priced, approved by the fixed rule, executed, verified, stamped, graded), the floors and the checklist, and compares each result with a committed scoreboard. It runs in CI on E1 PRs in under 2 minutes. Code runs execute their approved proposals and close through the verifier; the world snapshot is kept beside the run log so a resumed execution is verified against the snapshot from its first start. Section 6 decision 2's state oracle (the simulator compares every target with its internal state) is added on the simulator's side.

**Blocked by:** 19a: The verifier stamps landed

**Status:** ready-for-agent

**Owner's decision (2026-12-04):** the expected stamp lives in the committed scoreboard only. Answer keys, `e1/answer-key.mjs`, `e1/development-keys.json` and the world version stay as they are; this overrules section 6's "an expected stamp in every answer key".

- [ ] `verify:e1` is green in under 2 minutes, locally and in CI.
- [ ] A changed stamp, verdict or floor fails it, naming the case.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
