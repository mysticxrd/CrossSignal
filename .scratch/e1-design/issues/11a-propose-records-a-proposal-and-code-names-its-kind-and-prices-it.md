# 11a: `propose` records a proposal, and code names its kind and prices it

**Slice of:** 11: `propose`: schema, kind of action, rupees

**What to build:** `propose` in a strict schema: a cause (the 8 names or other), a note, a summary, cited records, up to 6 effects (each type once), asks, side findings and, with no effects, a recheck time. Shape errors come back with a note naming the fix; a mixed kind is recorded, not refused. Code derives the kind of action from the set of effect types and prices the targeted orders as the backend shows them now, summing as the answer key sums (`e1/tools/pricing.mjs`). The outage notice (06b) and the deploy rollback (06d) already validate and price.

**Blocked by:** 10b: `wait` moves the case clock, and one toolset hash covers every tool

**Status:** done

- [x] A set matching no kind is "mixed" and fails.
- [x] For each development case, an oracle proposal prices the key's `recoverable_paise`.
- [x] Asks never also target an order.
- [x] `npm test` and `npm run lint` pass.
