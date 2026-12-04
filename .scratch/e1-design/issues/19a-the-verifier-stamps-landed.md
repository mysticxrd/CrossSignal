# 19a: The verifier stamps landed

**Slice of:** 19: The verifier stamps landed, and `verify:e1`

**What to build:** Section 6 decisions 1-3: a verifier apart from the executor (`e1/verifier.mjs`). It takes a whole-world snapshot of the raw backend when execution starts, re-reads the world after it, checks each landed operation's record as decision 3 lists (capture, mark-paid, webhook, plugin, deploy, notify), and writes the `verification` event and the stamp's landed tier: `verified`, `mismatch` (status `verification_mismatch`) or `not_run(reason)`. Pre-existing disagreements are tagged, never charged. An import walk bars it from the executor, pricing, approval, the answer key, the grader and the simulator. Fixed and realised stay `not_run` (tickets 22 and 23). The simulator's state oracle, `world_change` and wiring execution into code runs are 19b's or later.

**Blocked by:** 18: The executor applies a proposal once

**Status:** done

- [x] Every development case's oracle proposal, executed, stamps landed `verified`, each targeted pair resolved.
- [x] A write nobody announced, an outcome the backend contradicts, a world moved since the approval and a duplicate key each stamp `mismatch`.
- [x] The stamp is computed without the answer key (import walk).
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
