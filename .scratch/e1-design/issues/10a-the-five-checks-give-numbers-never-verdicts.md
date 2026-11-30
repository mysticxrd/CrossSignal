# 10a: The five checks give numbers, never verdicts

**Slice of:** 10: Checks, `wait` and the toolset hash

**What to build:** `store_revenue`, `payment_outcomes`, `compare_records`, `late_authorizations` and `webhook_delivery_stats` read the backend for a window of at most 7 days, cut at "now", and for the same window 7 days earlier (spec F9), and answer counts and rupees in rows, with no record ids. The week before is `null` where it starts before the store's first order. A lint in the toolset fails any code-written text (every note and error, and the whole result of a check) that holds a cause name or a judgement word; tool names are cut out first, and record text (issues, messages, order notes) is not linted.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Each check matches an oracle counted from the world's own records, not through the backend, on a #670, a late-authorization and a webhook-disabled case, across a page boundary.
- [x] A planted "anomaly" and a planted cause name each fail the lint; every note template passes it.
- [x] No check result holds a record id; `week_before` is `null` at the start of the world.
- [x] `npm test` and `npm run lint` pass.
