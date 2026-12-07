# 27d: A session starts again after a kill

**Slice of:** 27: Session log, notices and inbox

**What to build:** A session killed during an investigation closes the open run `crashed` and restarts it once under ticket 16's rule; killed while a proposal waits, it reopens the run log and keeps waiting. No notice is written twice and no run id is claimed twice.

**Blocked by:** 27c: A fix waits for the merchant's yes, no or expiry

**Status:** ready-for-agent

- [ ] Crash tests through `killedWhen`: killed mid-run and killed awaiting a decision; the restarted session's log matches one that was never killed, past the kill.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
