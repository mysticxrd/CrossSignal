# 45E: Proved on unfamiliar wording and wrong evidence

**Design:** `.scratch/e1-design/45c-45f-figure-claims-design.md`

**What to build:** Correct and incorrect claims on the same evidence, changing one thing at a time: paid swapped with captured, current with prior, hours with days, rupees with paise, order counts with revenue, plus an unrelated matching number, a wrong sign, a rounding error, missing rows, stale or invented references, and numbers introduced by shortening. Include new paraphrases, and missing evidence where "unable to verify" is the right answer. Keep an independent evaluation set apart from development. Never use the sealed judge test to tune this work.

**Blocked by:** 45D

**Status:** done

- [x] Coverage target, set by the owner before testing: at least 90% of claims with enough evidence get a decision. Measured in `reports/e1/figure-eval.md`: claims 100% (met); the prose check 29.1% (missed).
- [x] Report counts with intervals: false verification, false alarms, unknowns and coverage by metric and wording. Report any verification from the wrong source separately. Wilson 95% intervals; wrong-source verification 0.
- [x] Targets: at least 90% caught, at most 10% false alarms, at most 10% of moved values accepted. Claims meet all three; the prose check meets false alarms (4.8%) and moved values accepted (1.2%) and misses caught (19.0%).
- [x] Repeat the saved-log stress test on matched denominators and publish both the covered and the whole-batch results. `node scripts/e1-figures.mjs runs <dirs> --perturb` prints both; dev-1 and dev-2 results are in the PR.
- [x] The check stays advisory until the owner reviews the failures and approves enforcement. Nothing enforces it; the failures are listed in the report for that review.
