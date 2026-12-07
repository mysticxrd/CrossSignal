# 27: Session log, notices and inbox

**What to build:** The demo session's trigger loop, notices and inbox.

**Design:** `.scratch/e1-design/27-session-design.md`

**Slices** (one ticket and one PR each, each built on `origin/main`): 27a: The session log opens and re-arms dips on the case clock · 27b: No cause, wait and the watch close a dip · 27c: A fix waits for the merchant's yes, no or expiry · 27d: A session starts again after a kill.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** ready-for-agent

- [ ] Lifecycle tests.
- [ ] `npm test` and `npm run lint` pass.
