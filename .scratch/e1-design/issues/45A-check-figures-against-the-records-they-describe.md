# 45A: Check figures against the records they describe

**Design:** Follow-up to ticket 45 under `.scratch/e1-design/23-judge-v2-design.md`. The owner approved this slice after the dev check caught 19 of 30 figure plants and flagged 11 of 34 clean proposals.

**What to build:** For recognised claims, check the measure, period and direction against the reports the investigation read. Calculate elapsed hours from window boundaries and distinguish plugin issue references from quantities. Keep the figure check advisory. Do not change the judge prompts, the grader or the control labels.

**Blocked by:** 45

**Status:** done

- [x] Catch at least 27/30 dev plants and flag at most 3/34 clean proposals. Check the corrected versions of the 11 previously missed claims on the same evidence.
- [x] Reject unrelated values, reversed changes, wrong periods and unknown plugin references. Distinguish a planned recheck from a historical claim.
- [x] Report flags and the acceptance of moved figures on the saved dev runs, including the limits of the arithmetic fallback.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
