# 22b: Realised rupees and their gap

**Slice of:** 22: Watch, realised rupees and the confusion table

**What to build:** Section 6 decision 5. The verifier adds `realised` to the `verification` event: the paise of the priced proposal's recoverable orders whose end state it confirmed, and every other recoverable order in a gap with its reason (refused, not reached, expired, world_change). The stamp's realised is that figure; a proposal that recovers nothing realises 0 (`realised-zero`); a run not approved or with a mismatch keeps it not run. A gap is listed by 22c's table as `pricing_vs_execution` (`report-flag`); moving it into the grader's check modes is a grader change, asked for separately.

**Blocked by:** 22a: The watch stamps fixed

**Status:** ready-for-agent

- [ ] The oracle's realised equals the priced recoverable paise on every recovery case.
- [ ] A stop before a mark-paid shows its order as `not_reached`, a refused capture as `refused`, a payment refunded before capture as `expired`.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
