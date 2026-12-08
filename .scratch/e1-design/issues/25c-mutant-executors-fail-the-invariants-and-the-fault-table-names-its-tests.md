# 25c: Mutant executors fail the invariants, and the fault table names its tests

**Slice of:** 25: Property tests and the rest of the fault table

**What to build:** The mutant-executor row: five mutants (no intent line, mark-paid before capture, ignores a stop, resends a landed write, writes outside the proposal), each run on the fixed seeds and caught by at least one invariant, while the unmutated executor raises none. The fault table as data (`tests/e1-fault-table.test.mjs`): each row names a test file and title, and the test fails if one is missing.

**Blocked by:** 25b: Five invariants hold at every crash point on a fixed seed list

**Status:** ready-for-agent

- [ ] 5/5 mutants caught, each naming the invariant that caught it; the unmutated executor is flagged by none.
- [ ] Every fault-table row names a test that exists.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
