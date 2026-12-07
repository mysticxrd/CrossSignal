# 27b: No cause, wait and the watch close a dip

**Slice of:** 27: Session log, notices and inbox

**What to build:** `investigate` wired to `runCase` on one simulator journal per session with code policies. A proposal with no effects is approved by the fixed rule: no cause sends the quiet notice and starts the watch; a wait sends the quiet notice and sets a re-check timer, where code measures the trigger again and starts a fresh run only if it still crosses (`persist-crosses`), else the watch starts from `recheck_at`. The `SessionWatch` seam and `stubWatch`: resolved or uncertain sends the quiet notice and closes the dip `watch`; reopened starts a fresh run. A 4th investigation sends the failure notice and closes `run_cap`.

**Blocked by:** 27a: The session log opens and re-arms dips on the case clock

**Status:** ready-for-agent

- [ ] Lifecycle tests: closes `watch` (resolved, uncertain); reopened starts a fresh run; a re-check that still crosses starts a run and one that doesn't starts the watch; the 4th investigation closes `run_cap`.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
