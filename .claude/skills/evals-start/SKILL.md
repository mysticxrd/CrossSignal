---
name: evals-start
description: "Choose the next evaluation step and identify blockers."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Ask for the track, stage and last human decision if unclear. Default to E1.

- **Typed by the owner:** recommend one explicit command ($ in Codex, / in
  Claude), explain why, name its prerequisite and stop.
- **Reached from AGENTS.md, design or pr:** pick the route the task calls for,
  open `.claude/skills/<name>/SKILL.md` as a file (these skills can't be
  invoked by an agent) and apply it to the current step. Say which method you
  used and any unmet prerequisite.

Routes:

- Existing process of uncertain quality, or an evaluator to improve →
  eval-audit, then the specialist its finding calls for.
- Missing coverage or no examples → generate-synthetic-data.
- Friction reading a proposal or trace, or a change to a human review
  screen → build-review-interface.
- Independent reading pending → error-discovery for human instructions only.
- Analysis permitted under the review boundaries → error-discovery for coding,
  recoding and prioritization. If confirmation on current main is missing, wait.
- Any check to write in code, whatever prompted it → write-code-eval, which
  asks the owner when no confirmed failure or written rule backs it. Leave
  interpretation to humans.
- Judge work, or no route fits → the review boundaries alone. Say so.
- After an approved change, recommend fresh independent review and re-audit.

Defer write-judge-prompt and validate-evaluator. Skip evaluate-rag.
