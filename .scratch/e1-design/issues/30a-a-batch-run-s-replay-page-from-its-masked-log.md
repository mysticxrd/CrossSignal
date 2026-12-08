# 30a: A batch run's replay page from its masked log

**Slice of:** 30: The `/e1` route

**What to build:** `e1/view-run.mjs`, a pure function of one batch run log's events (and its results row, if any), and its HTML: the strip, the header (run, batch, case, repeat, world, model or code policy, case clock), each turn's labelled reasoning, the agent's words and its calls, the proposal, the priced proposal, the fixed-rule decision, the execution rows and stamp (`execution`, `stamp` and `strip` exported from `e1/view-html.mjs`, not copied), the grade from an answer key the agent never saw, and the close.

**Blocked by:** None - can start immediately

**Status:** done

- [x] Both v1 fixtures, masked by `maskLog`, render every part in log order; reasoning and agent text appear only inside their labels.
- [x] Record text stays text (a `<script>` in a tool argument is escaped); no answer-key field outside the grade part; the strip on the page.
- [x] The same bytes under two `TZ`/`LANG`; 390 px with no sideways scroll on the 90-line fixture.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
