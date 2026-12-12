# 45E: Proved on unfamiliar wording and wrong evidence

**Design:** Covered by 45C's `/design`. The owner put it on the roadmap on 2026-12-12 (Plan A).

**What to build:** Correct and incorrect claims on the same evidence, changing one thing at a time: paid swapped with captured, current with prior, hours with days, rupees with paise, order counts with revenue, plus an unrelated matching number, a wrong sign, a rounding error, missing rows, stale or invented references, and numbers introduced by shortening. Include new paraphrases, and missing evidence where "unable to verify" is the right answer. Keep an independent evaluation set apart from development. Never use the sealed judge test to tune this work.

**Blocked by:** 45D

**Status:** ready-for-agent

- [ ] A minimum coverage target is set before testing.
- [ ] Report counts with intervals: false verification, false alarms, unknowns and coverage by metric and wording. Report any verification from the wrong source separately.
- [ ] Targets: at least 90% caught, at most 10% false alarms, at most 10% of moved values accepted.
- [ ] Repeat the saved-log stress test on matched denominators and publish both the covered and the whole-batch results.
- [ ] The check stays advisory until the owner reviews the failures and approves enforcement.
