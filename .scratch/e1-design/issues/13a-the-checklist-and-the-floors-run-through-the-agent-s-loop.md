# 13a: The checklist and the floors run through the agent's loop

**Slice of:** 13: The checklist baseline and the floors

**What to build:** A code provider that answers the loop's sends in Nebius's shape from a code policy (an async generator that yields turns of tool calls), with a zero-price card and a ledger of ceiling zero, so nothing leaves the process and nothing is spent. `codeRun` runs a policy on one case through `runCase` (admission, header, loop, one restart of a void run), prices and decides a proposed run with `pricedProposal`, `decide` and the fixed rule, closes it with every tier not run (no executor before ticket 18) and grades it. The checklist baseline (02-evals decision 1): one single-signal rule per cause, in order, first match wins, read through the agent's tools; playbooks pick targets by formula. Its changes after v1, each made only because a clean development case failed, are logged in `CHANGES`. The three constant floors (decision 7): always no cause, always #670, always wait.

Overrulable choices: `ga4` (rule 6 reads orders placed from `store_revenue` as the stand-in for sessions, since GA4 counts whole days and the window is 24 h), `read-issue` (the affected plugin version is a constant read from issue #670, not read in the run), `wait-none` (the wait floor names `webhook_delayed`, the one cause whose answer is to wait; the alternative names `none`), `670-playbook` (the #670 floor proposes only `update_plugin`, since a floor reads no order), `thresholds` (`THRESHOLDS`: rise at 10 and 3x, drop at 0.7x, deploys within 48 h, recheck in 6 h), `decline` (the code run is approved by the fixed rule as every eval run is; the alternative logs a no).

**Blocked by:** 12c: An outage notice may reach a lookalike failure; 16: Admission, void restarts and the forced-proposal budget; 17: Approval record and fixed rule

**Status:** done

- [x] Gate 4: the checklist passes every clean development case, and fails some decoy or lookalike cases, each with a named reason; the test computes both from the keys and the graded logs.
- [x] Each floor reads no record and passes exactly the cases its constant answer fits, as the keys say.
- [x] A code run's log is written by the runner, the loop and the approval module; it spends nothing.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
