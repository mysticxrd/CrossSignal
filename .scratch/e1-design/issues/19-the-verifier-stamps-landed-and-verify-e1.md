# 19: The verifier stamps landed, and `verify:e1`

**What to build:** The verifier re-reads the raw backend and stamps landed; `npm run verify:e1` runs the offline proof.

**Blocked by:** 18: The executor applies a proposal once

**Status:** done

**Slices** (one ticket and one PR each, each built on `origin/main`): 19a: The verifier stamps landed · 19b: `verify:e1` runs the offline proof in CI · 19c: Resumed runs keep their snapshot, and the simulator's state oracle · 19d: The kept snapshot is anchored in the run log.

- [x] `verify:e1` is green in under 2 minutes.
- [x] The stamp is computed without the answer key.
- [x] `npm test` and `npm run lint` pass.
