# 25a: A stop that splits a capture from its mark-paid is labelled, not a mismatch

**Slice of:** 25: Property tests and the rest of the fault table

**What to build:** The owner's `tag-split` (`.scratch/e1-design/25-property-design.md`). The stop stays read before every operation. The verifier labels a targeted order a stop, the switch or an unreadable control read left paid but not marked (`split_by_stop`, with the halt's `by`) instead of charging it as `unresolved`: only when the run log has that `stop`, the order's capture landed, the approved proposal marks it paid, and no mark-paid of it was sent. A mark-paid the backend refused, or one that landed and was undone, stays `unresolved`, and so does an order the proposal only captures. The field is written only when it lists an order, so every recorded run log still replays byte for byte (ticket 24). The fault table's missing rows: the stop between a capture and its mark-paid (world and stamp), an unreadable control read between operations, and a 429.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** done

- [x] A stop, the switch or an unreadable read between a capture and its mark-paid: the stamp is `verified`, the order is in `split_by_stop` and the realised gap as `not_reached`, and nothing more is sent.
- [x] A refused mark-paid after its capture is still `unresolved`, a mismatch with no realised figure.
- [x] An unreadable read between orders stops there, and a resume under the old approval refuses.
- [x] A 429 not found landed is `refused`, stops the run and is never sent again; one whose write landed is `reconciled`.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
