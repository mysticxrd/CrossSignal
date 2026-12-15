---
name: eval-audit
description: "Audit six areas of an evaluation process read-only."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Inventory allowed artifacts and their versions. Read-only, no external pulls.
For each area report problem, OK or unknown with a source pointer or gap.
Rank findings by merchant impact and give one concrete next step per finding.

1. Error analysis — do documented failures come from observed runs? Are
   counterexamples and recoding recorded?
2. Evaluator design — one explicit binary criterion? Prefer deterministic
   checks where possible. Flag similarity proxies and vague aggregate scores.
3. Judge validation — does public documentation show independent human
   labels, split isolation, sensitivity and specificity? Accuracy can hide missed failures.
4. Human review process — domain expertise, independence, proposal before
   trace, navigable evidence and protected drafts?
5. Labeled data — coverage, sampling bias, class counts, missing labels and
   uncertainty? Separate purposeful discovery from rate estimation.
6. Pipeline hygiene — pinned identities, leakage checks, regression coverage,
   owners and re-audit after model, prompt or simulator changes?

If evidence is absent, say unknown and recommend independent discovery
or simulator planning before new checks. Never infer private results.
