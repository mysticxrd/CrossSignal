# 06b: A UPI or bank outage, with background payment failures

**Slice of:** 06: Other causes and the 16 development answer keys

**What to build:** The baseline gains ordinary payment failures at a steady rate per method, so a failed payment alone no longer names a cause. An outage cause fails one method's (or one bank's) payments from its start for a drawn span; the order is never paid and nothing is held, so nothing is recoverable and the right proposal is a notice. Its answer-key rule and two development cases (dev-13, dev-14) join. World bump (e1-world-12); a test that fails only from the bump computes its expectation from the records (PR 56).

**Blocked by:** 06a: Answer keys for the 12 cases the world builds, and the no-cause window split

**Status:** ready-for-agent

- [ ] An outage case crosses the trigger and passes the counterfactual check; without the outage, the background failures alone never cross.
- [ ] The baseline's failure share per method matches the version's setting within the margin the test states.
- [ ] 14 development keys recompute byte for byte.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
