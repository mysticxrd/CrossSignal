# 45F1: Compact evidence with an offline loss report

**Design:** `.scratch/e1-design/45c-45f-figure-claims-design.md`

**What to build:** Code turns every result a run read into compact facts for the judge: check results whole; list results grouped by their exact non-identifier fields with counts, every record id, money in paise and time ranges; partial pages and failed calls said as such. Evidence the proposal never cited stays in. A proposal without claims is compacted the same way. An offline report measures what compaction loses on the dev controls; no model call.

**Blocked by:** None (reads results only)

**Status:** ready-for-agent

- [ ] Every result index and source id in raw is in compact, for all dev controls.
- [ ] Fixed code queries (counts by status and event, paise sums, min-max, attempts) answer the same on raw and compact; the 45B checker gives the same outcome on both.
- [ ] Every hand-labelled contradiction witness of the dev controls labelled `contradicted_cause: present` survives.
- [ ] d052 shows 8 visible order.paid deliveries with 6 attempts each; d003 shows its page is partial, 8 of 23.
- [ ] Median and largest size reduction reported.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
