---
name: generate-synthetic-data
description: "Plan feasible simulator cases and counterexamples."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Start with a documented coverage gap. Propose simulator dimensions,
allowed values and dependencies. Stop for human approval of dimensions.
Then draft a small tuple table for a domain expert to accept or reject.

Pair a plausible incident with a benign counterexample. Vary one factor
where feasible. For example, contrast delayed reporting with an actual
drop. List timestamps, available signals, hidden assumptions and which
permitted observation could distinguish them. If none can, expect uncertainty.

Reject impossible event order, inconsistent totals, future evidence,
duplicates and wording that leaks the answer. Only after human tuple review
describe neutral inputs separately from expected observations. Report gaps
and simulation limits. No dataset writes, generation calls or runs.
