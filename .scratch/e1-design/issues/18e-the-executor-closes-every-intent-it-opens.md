# 18e: The executor closes every intent it opens

**Slice of:** 18: The executor applies a proposal once

**What to build:** Four findings a local review raised on 18d (PR 87), listed under "Not in this PR" in PR 88, in `e1/executor.mjs`. (1) A resume whose operation is refused (4xx) closes the open intents still unsent (`not_sent`, reason `op_refused`), after the refused operation's own outcome. (2) An open intent the replan no longer makes is closed when the run finishes `applied` (reason `not_planned`). (3) On a halt, `stop` is written before the closures, and a refused resume writes its `guard_catch` before its closures, so a crash between them cannot change the reason the next resume gives. (4) A plan with nothing to send, and nothing sent before, still reads the controls once and checks the events are the whole run log, so execute never reports `applied` with the switch on or a stale copy; its `stop` names no operation (`before: null`). An unknown result still leaves open intents for the next resume to settle.

**Blocked by:** 18d: Stops and the global switch are read before every operation

**Status:** done

- [x] Each fix has a test whose run log breaks the dangling-intent rule or reports the wrong status without the fix, and fails under a mutant of it.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
