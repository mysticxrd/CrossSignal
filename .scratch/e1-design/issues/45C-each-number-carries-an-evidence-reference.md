# 45C: Each number carries an evidence reference

**Design:** Needs `/design` first. Comes from the 45A findings (2026-12-12): matching digits cannot prove a claim. The owner put it on the roadmap on 2026-12-12 (Plan A): it waits for 47, and whether to build it depends on the real rate of wrong numbers that 46 and 47 show.

**What to build:** A small structured claim: stable ID, metric, unit, source result reference, row filters, current and baseline periods, operation, precision and where the number is used. The model chooses the references. Code resolves them against the results shown in the same run, with no answer key, no unread records and no live refetch. Code also checks the tool, rows, status, currency, time zone, period boundaries and that the periods are comparable. Paid, placed and captured stay separate measures. A value the model supplies never counts as proof.

**Blocked by:** 47, `/design`

**Status:** ready-for-agent

- [ ] Invented IDs, mismatched units, incompatible periods and unsupported combinations are rejected.
- [ ] The worked case resolves from the records themselves: captured revenue ₹2,63,211.74 against ₹4,73,479.25.
- [ ] The prompt or schema change is versioned separately, and the original benchmark is kept for comparison.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
