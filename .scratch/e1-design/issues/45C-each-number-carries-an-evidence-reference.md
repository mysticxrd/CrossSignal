# 45C: Code resolves an evidence reference to its value

**Design:** `.scratch/e1-design/45c-45f-figure-claims-design.md` (owner's "build", 2026-12-12). Comes from the 45A findings: matching digits cannot prove a claim.

**What to build:** A small structured claim (id, metric, source, row filters, period, baseline, operation, precision) and a pure resolver. Code resolves the claim against the results shown in the same run, with no answer key, no unread records and no live refetch: the source must be a check result the run read, filters must name keys and values its rows hold, money is summed in integer paise, a baseline is the same report's prior period and not null, and paid and placed orders are never summed together. A claim carries no value; one that tries is rejected. No schema or prompt change in this slice.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Invented sources, unknown filters, mismatched units, an absent or zero baseline and unsupported combinations are rejected with a reason.
- [x] The worked case resolves from the records themselves: captured revenue ₹2,63,211.74 against ₹4,73,479.25, a fall of 44.4%.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
