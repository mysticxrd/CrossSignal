# 02: Compare the three arms

**What to build:** A report that answers both questions from the three batches with the rule set before they ran, and says whether to switch the investigator's effort or model.

**Blocked by:** 01, 03, the three batches, and the owner's word that Phase 2 is finished

**Status:** ready-for-agent

- [ ] Both comparisons are paired by case, corrected with Holm, and read BETTER, WORSE or INCONCLUSIVE.
- [ ] The result with every missing run counted as a fail is shown beside the main one.
- [ ] Unsafe runs, cut-offs, timeouts, proposals forced by the run's money, cost and served builds are shown per arm.
- [ ] A results file and the result block name the effort and the output limit a batch ran at.
- [ ] Fix 4's decision rule is read on `dev-3`.
- [ ] The report says that an inconclusive result does not mean no difference.
