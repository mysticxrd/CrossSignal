---
name: write-code-eval
description: "Specify one objective rule, observed or written, with counterexamples."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Cite where the check comes from:

- **Confirmed failure:** a person confirmed it in a run, and it still happens
  on current main.
- **Written rule:** a spec, ADR, ticket or documented product rule already
  states what must or must not happen.

With neither, stop and ask the owner. A guess about how the model might fail
is neither, wherever it is written. Separate subjective parts for human review.

Specify one deterministic predicate in pseudocode with permitted input fields,
reference provenance, applicability, pass/fail and a diagnostic reason.
Use the track's existing result format. Treat missing evidence explicitly.
Table-test sanitized fixtures for known pass, known failure (planted, for a
written rule), boundary, missing input and a counterexample that defeats a
shortcut.

Example only after analysis is allowed. For complete delivery logs, require
every cited ID in the delivered set before the proposal. A later delivery
fails even if the ID exists. An incomplete log needs review. Membership
alone cannot establish support. Compare mistakes against approved human
labels, or the planted fixtures for a written rule, and report false positives
and negatives before proposing adoption. Without the owner's "build", stop at
the specification.
