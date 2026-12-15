---
name: error-discovery
description: "Guide blind review and later code sanitized observations."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

During independent review, give only the human sequence in the boundaries
and stop. Do not collect observations in chat.

Once all analysis conditions hold, use only the supplied sanitized extract.
1. Open coding — attach a short descriptive observation to a pseudonymous
   run and evidence pointer. Retain successes, uncertainty and disagreements.
2. Axial coding — group related observations by mechanism. Propose definitions,
   inclusion and exclusion rules, examples and counterexamples. Separate
   missing evidence, investigator errors, presentation and scoring defects.
3. Stop for human validation. Version accepted definitions, then recode
   the whole extract including early runs. Preserve original opinions and
   report overlap disagreements separately. Count distinct affected runs
   over eligible runs, missing data and new categories per pass.
4. Prioritize by harm, recurrence, confidence and cost to verify. Keep rare
   authority failures visible. Report coverage gaps and a falsifying example.
   Apply the current-main confirmation rule before recommending a fix.
