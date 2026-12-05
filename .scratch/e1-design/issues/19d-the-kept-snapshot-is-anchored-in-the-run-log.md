# 19d: The kept snapshot is anchored in the run log

**Slice of:** 19: The verifier stamps landed, and `verify:e1`

**What to build:** 19c keeps the world snapshot beside the run log with its own sha256, which catches a torn or edited file but not one rewritten together with its hash. The run log is append-only and hash-chained, so keeping a snapshot also appends a `snapshot_kept` event carrying its sha256 (the owner's one new event type, 2026-12-06). The file is written first and the log line is the commit point: a crash between the two leaves a file with no anchor, which is refused, and a retake is allowed while no operation has begun. Loading a snapshot checks the file against the latest anchor; `cardinality` places every anchor between the approval and the first operation, and requires the verification to name the anchored snapshot.

**Blocked by:** 19c: Resumed runs keep their snapshot, and the simulator's state oracle

**Status:** done

- [x] A snapshot file rewritten together with its self-hash is refused against the anchor in the run log.
- [x] A crash between the file and its log line leaves a run that is refused until the snapshot is kept again, which is allowed before the first operation.
- [x] A resumed execution still verifies against the anchored snapshot; `cardinality` rejects an anchor outside approval..first operation and a verification naming another snapshot.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass, and `verify:e1` still says 16 cases match the scoreboard.
