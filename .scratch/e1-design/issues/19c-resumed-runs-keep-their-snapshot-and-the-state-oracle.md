# 19c: Resumed runs keep their snapshot, and the simulator's state oracle

**Slice of:** 19: The verifier stamps landed, and `verify:e1`

**What to build:** The world snapshot taken when execution starts is kept beside the run log (ADR 0007: derived, beside, never inside it), so an execution resumed after a crash is verified against the snapshot from its first start, never one taken after some operations landed. Section 6 decision 2's state oracle: in the simulator, every target of a landed operation is also compared with the simulator's internal state, outside the verifier's import walk, so a backend read that lies is caught.

**Blocked by:** 19b: `verify:e1` runs the offline proof in CI

**Status:** ready-for-agent

- [ ] A run killed mid-execution and resumed stamps landed against the snapshot from its first start; a missing or altered snapshot is refused, never retaken.
- [ ] A backend read that hides a landed write is caught by the state oracle, naming the target.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
