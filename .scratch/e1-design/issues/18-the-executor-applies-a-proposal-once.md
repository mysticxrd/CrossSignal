# 18: The executor applies a proposal once

**What to build:** The executor checks every effect, applies them in the fixed order with idempotency keys and intent/outcome lines, stops at the first refusal, and resumes by re-reading.

**Blocked by:** 07: A simulator that remembers landed writes; 17: Approval record and fixed rule

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`): 18a: The executor captures once and reconciles on resume · 18b: Mark-paid lands once, keyed in the order · 18c: Config effects and customer updates · 18d: Stops and the global switch are read before every operation · 18e: The executor closes every intent it opens · 18f: Approval and the stop's key.

- [x] Lost-ack and crash rows of the fault table pass.
- [x] A resumed capture already landed is logged `reconciled`, never repeated.
- [x] `npm test` and `npm run lint` pass.
