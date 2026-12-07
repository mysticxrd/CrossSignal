# 27a: The session log opens and re-arms dips on the case clock

**Slice of:** 27: Session log, notices and inbox

**What to build:** `e1/session-log.mjs` (one append-only, hash-chained `session.jsonl`, ADR 0007's format with its own event types), `e1/notices.mjs` (the urgency of every notice, the failure notice's template, `sent: false`, and the simulated phone inbox up to a cursor) and `e1/session.mjs`: a session under the global batch lock, one case clock moved only by `advance('1h' | '6h' | 'next_event')`, which stops at the first crossing or re-arm; a crossing opens a dip with its trigger record and starts an investigation through an `investigate` port; a run that fails sends the urgent failure notice and closes the dip `failed`; the store re-arms once the trailing 24 h is back within 10%. The state is rebuilt from the log alone.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Lifecycle tests: a dip opens at the first crossing with its trigger record's bytes; a crossing inside an open dip opens nothing; a failed run closes the dip `failed` with one urgent notice whose figures are the trigger record's; the dip re-arms at the hour the world's measure says; a reopened session rebuilds the same state from the log.
- [x] Every notice line says `sent: false`; the notices and the session log import nothing that can send (the session reaches the provider only through the runs it starts).
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
