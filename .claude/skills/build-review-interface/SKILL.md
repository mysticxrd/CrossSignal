---
name: build-review-interface
description: "Inspect the existing merchant review and trace explorer."
disable-model-invocation: true
---

Modified by CrossSignal from ai-evals-course/evals-skills (Apache-2.0). See [credits](../evals-start/SOURCES.md).

First read and apply [review boundaries](../evals-start/boundaries.md). Stop if unavailable.

Guidance only. Compare .scratch/merchant-review/spec.md and implemented
tickets with the existing explorer using fictional examples. Report gaps,
evidence and the smallest acceptance check. Never build a second app.

- Check proposal amounts, timing, warnings, asks and expandable citations.
  With no proposal, preserve direct observation without inventing a judgment.
- Check server responses and deep links before save, including outcome leaks.
  After save, follow attempts, invocations, nested calls and results in order.
  Keep evidence delivery distinct from retrieval and inspection.
- Check historical request labels against the boundaries. Render untrusted
  text inertly. Collapse repetition while keeping details accessible.
- Check keyboard and narrow layouts, draft recovery on navigation, retry,
  duplicate saves, conflicts, reviewer isolation and restart. Flag missing
  controls as gaps. Never test against real notes.
