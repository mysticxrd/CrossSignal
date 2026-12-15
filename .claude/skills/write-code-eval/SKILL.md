---
name: write-code-eval
description: "Specify one observed objective rule with counterexamples."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Require one human-confirmed observed failure and current-main confirmation.
If either is missing, stop. Separate subjective parts for human review.

Specify one deterministic predicate in pseudocode with permitted input fields,
reference provenance, applicability, pass/fail and a diagnostic reason.
Use the track's existing result format. Treat missing evidence explicitly.
Table-test sanitized fixtures for known pass, known failure, boundary,
missing input and a counterexample that defeats a shortcut.

Example only after analysis is allowed. For complete delivery logs, require
every cited ID in the delivered set before the proposal. A later delivery
fails even if the ID exists. An incomplete log needs review. Membership
alone cannot establish support. Compare mistakes against approved human
labels and report false positives and negatives before proposing adoption.
Stop at the specification. Implementation needs separate approval.
