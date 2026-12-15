# 02d follow-up: Context fidelity

**What to build:** Show what actually changed across invocations, including switches into and out of shortening.

**Blocked by:** 02d and EVAL-01

**Status:** ready-for-agent

- [ ] Fold repeated context only with proof of equality before masking. Keep new, changed and uncertain instructions visible, including after a withheld invocation.
- [ ] Render safe rectangular data as tables. Keep the complete permitted masked representation available behind formatting.
- [ ] Test identical-looking redactions, missing context and policy-withheld fields. Give the last two distinct explanations.
