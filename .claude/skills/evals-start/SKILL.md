---
name: evals-start
description: "Choose the next evaluation step and identify blockers."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Ask for the track, stage and last human decision if unclear. Default to E1.
Recommend one explicit command ($ in Codex, / in Claude), explain why,
name its prerequisite and stop. Never invoke another skill automatically.

- Existing process of uncertain quality → eval-audit.
- Missing coverage or no examples → generate-synthetic-data for design only.
- Friction reading a proposal or trace → build-review-interface.
- Independent reading pending → error-discovery for human instructions only.
- Analysis permitted under the review boundaries → error-discovery for coding,
  recoding and prioritization. If confirmation on current main is missing, wait.
- Confirmed objective issue → write-code-eval. Leave interpretation to humans.
- After an approved change, recommend fresh independent review and re-audit.

Defer write-judge-prompt and validate-evaluator. Skip evaluate-rag.
