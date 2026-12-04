# 19: The verifier stamps landed, and `verify:e1`

**What to build:** The verifier re-reads the raw backend and stamps landed; `npm run verify:e1` runs the offline proof.

**Blocked by:** 18: The executor applies a proposal once

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`): 19a: The verifier stamps landed · 19b: `verify:e1` runs the offline proof in CI · 19c: Resumed runs keep their snapshot, and the simulator's state oracle.

- [ ] `verify:e1` is green in under 2 minutes.
- [ ] The stamp is computed without the answer key.
- [ ] `npm test` and `npm run lint` pass.
