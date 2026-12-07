# 22b: Realised rupees and their gap

**Slice of:** 22: Watch, realised rupees and the confusion table

**What to build:** Section 6 decision 5. The verifier adds `realised` to the `verification` event: the paise of the priced proposal's recoverable orders whose end state it confirmed, and every other recoverable order in a gap with its reason (refused, not reached, expired, world_change). The stamp's realised is that figure; a proposal that recovers nothing realises 0 (`realised-zero`); a run not approved or with a mismatch keeps it not run. A gap is listed by 22c's table as `pricing_vs_execution` (`report-flag`); moving it into the grader's check modes is a grader change, asked for separately.

**Blocked by:** 22a: The watch stamps fixed

**Status:** done

- [x] The oracle's realised equals the priced recoverable paise on every recovery case.
- [x] A stop between orders leaves the later ones `not_reached`, a refused capture its order `refused` (later ones `not_reached`), a payment refunded and never captured `expired`, an order Processing without our mark `world_change`; a mismatch has no realised figure; an execution refused before it ran leaves every order `not_reached`.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
