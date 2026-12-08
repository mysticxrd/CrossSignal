# 25: Property tests and the rest of the fault table

**What to build:** Property tests over the executor and verifier, and every remaining fault-table row.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`; design in `.scratch/e1-design/25-property-design.md`): 25a: A stop that splits a capture from its mark-paid is labelled, not a mismatch · 25b: Five invariants hold at every crash point on a fixed seed list · 25c: Mutant executors fail the invariants, and the fault table names its tests.

- [ ] A fixed seed list passes.
- [ ] `npm test` and `npm run lint` pass.
