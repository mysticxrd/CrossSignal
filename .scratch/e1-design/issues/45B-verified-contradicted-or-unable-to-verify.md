# 45B: Verified, contradicted or unable to verify

**Design:** Follow-up to ticket 45A under `.scratch/e1-design/23-judge-v2-design.md`, from the 45A findings (2026-12-12). The owner put it on the roadmap on 2026-12-12 (Plan A). It may run beside 46 and 47 because it changes only the advisory figure check, not what the judge reads.

**What to build:** Give every figure the checker looks at one of three outcomes. **Verified** needs matching evidence and arithmetic. **Contradicted** needs reliable, comparable evidence that gives a different answer. **Unable to verify** covers unrecognised wording, missing or ambiguous evidence, an absent prior period and a zero denominator. The old search for a matching number anywhere may suggest candidates, but on its own it cannot verify a claim. For each outcome, keep the exact phrase, where it appears, the evidence references, the calculation and the reason. Keep the check advisory and separate from pass, approval and execution.

**Blocked by:** 45A

**Status:** ready-for-agent

- [ ] Report unknowns separately, with how much each metric and wording covers, so a checker that answers "unable to verify" to everything cannot look successful.
- [ ] A number that only the fallback search matches is reported as unable to verify, never verified.
- [ ] Old run logs and figure reports stay readable.
- [ ] Dev plants and clean controls are reported in all three outcomes beside the 45A baseline (30/30 caught, 2/34 flagged).
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
