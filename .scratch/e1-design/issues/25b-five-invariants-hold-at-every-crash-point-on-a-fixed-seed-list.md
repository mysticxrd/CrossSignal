# 25b: Five invariants hold at every crash point on a fixed seed list

**Slice of:** 25: Property tests and the rest of the fault table

**What to build:** Property tests with fast-check (pinned exactly) over the executor and verifier on development cases (`.scratch/e1-design/25-property-design.md`): generated effect subsets, write faults (lost ack, no reply, 5xx, 400 in progress, 429), halts (stop, switch, unreadable) and in-process crashes, resumed until done; then invariants I1-I5 and agreement between the state oracle and the reader. The 2n+1 crash points enumerated on a three-order cut of dev-08. A fixed seed list in `tests/fixtures/e1-property-seeds.json`; `node scripts/explore-e1-properties.mjs` appends each failing seed and path.

**Blocked by:** 25a: A stop that splits a capture from its mark-paid is labelled, not a mismatch

**Status:** done

- [x] A fixed seed list passes, and every fault kind, halt kind, crash side and end status is reached on it.
- [x] All 13 crash points of the dev-08 cut end with every invariant holding.
- [x] A failure names the invariant and the record, with fast-check's seed and path.
- [x] The new files add at most 60 s of `duration_ms` locally. The final focused run took 33 s. Hosted CI timing is pending.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
