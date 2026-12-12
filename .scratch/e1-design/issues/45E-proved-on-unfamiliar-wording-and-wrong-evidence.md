# 45E: Proved on unfamiliar wording and wrong evidence

**Design:** `.scratch/e1-design/45c-45f-figure-claims-design.md`

**What to build:** Correct and incorrect claims on the same evidence, changing one thing at a time: paid swapped with captured, current with prior, hours with days, rupees with paise, order counts with revenue, plus an unrelated matching number, a wrong sign, a rounding error, missing rows, stale or invented references, and numbers introduced by shortening. Include new paraphrases, and missing evidence where "unable to verify" is the right answer. Keep an independent evaluation set apart from development. Never use the sealed judge test to tune this work.

**Blocked by:** 45D

**Status:** ready-for-agent

- [ ] Coverage target, set by the owner before testing: at least 90% of claims with enough evidence get a decision.
- [ ] Report counts with intervals: false verification, false alarms, unknowns and coverage by metric and wording. Report any verification from the wrong source separately.
- [ ] Targets: at least 90% caught, at most 10% false alarms, at most 10% of moved values accepted.
- [ ] Repeat the saved-log stress test on matched denominators and publish both the covered and the whole-batch results.
- [ ] The check stays advisory until the owner reviews the failures and approves enforcement.
