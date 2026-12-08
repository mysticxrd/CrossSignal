# 28d: Execution rows, the stop and the stamp

**Slice of:** 28: Live lab, renderer and approval card

**What to build:** The execution screen (a row per operation with its outcome, and Stop, which writes the run's stop file) and the stamp's three tiers captioned "Checked by re-reading Razorpay and WooCommerce, without knowing the right answer", landed and realised from the run log's stamp and fixed from the session's watch stamp.

Ticket 25a (owner, `tag-split`): the verification's `split_by_stop` lists orders a stop left charged but not marked paid; the stamp shows them as stopped by a person or the switch, never as a mismatch.

**Blocked by:** 28c: `npm run e1:lab` drives a session from the browser

**Status:** ready-for-agent

- [ ] A stop set before approval shows the decision `stop_on`; the rows equal the run log's operations; the tiers equal `stamp` and `watch_stamp`.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
