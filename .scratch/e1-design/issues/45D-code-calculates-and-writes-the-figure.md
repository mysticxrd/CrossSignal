# 45D: Code calculates and writes the figure

**Design:** Covered by 45C's `/design`. The owner put it on the roadmap on 2026-12-12 (Plan A).

**What to build:** A small set of allowed calculations, with money in integer paise, explicit rounding and signed changes. Code writes the whole factual phrase: metric, direction, amount or percentage, and the comparison period. That way, correct arithmetic can never sit beside "rose" or the wrong metric. The model writes the explanation around it. Validate the references, and after shortening scan the summary, the cause note and the side findings again. An unverified figure is replaced by a plain statement of uncertainty, or left out with its reason kept. Store the source values, the formula, the written text and the version for replay. A verified number does not establish the proposed cause.

**Blocked by:** 45C

**Status:** ready-for-agent

- [ ] Missing references, unsupported raw numbers and unresolved placeholders never silently become verified.
- [ ] The worked case renders as a fall of about 44% in captured revenue against the same hours a week earlier.
- [ ] Numbers introduced by the summary shortener are caught.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
