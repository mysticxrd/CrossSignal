# 18f: Approval and the stop's key

**Slice of:** 18: The executor applies a proposal once

**What to build:** Three findings a local review raised on 18d (PR 87), listed under "Not in this PR" in PR 88, in `e1/approval.mjs`, `e1/controls.mjs` and `e1/run.mjs`. (5) `decide()` reads the whole controls state, so an unreadable merchant stop blocks a yes and is logged `switch_unreadable` although the switch read fine: read only the switch in decide, or record a reason that names the control that failed. (6) A yes given while the merchant's stop is already on is recorded approved, then the executor halts before op 1 and the approval is spent with nothing run: refuse the yes while the stop is on (e.g. reason `stop_on`), or let `checkApproval` allow execution when the stop came before any `op_intent`; pick one and give the other as the overrule. (7) `fileControls` keys a run's stop on its exact run id, but a restarted attempt gets `${runId}-a2` (`restartId`), so a merchant's stop misses the restart: key the stop on the base run (or case) id, or have the caller check both.

**Blocked by:** 18d: Stops and the global switch are read before every operation

**Status:** ready-for-agent

- [ ] Each fix has a test that fails without it, and fails under a mutant of it.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
