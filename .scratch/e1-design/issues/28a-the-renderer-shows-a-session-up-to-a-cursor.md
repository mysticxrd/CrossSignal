# 28a: The renderer shows a session up to a cursor

**Slice of:** 28: Live lab, renderer and approval card

**What to build:** `e1/view.mjs`, `sessionView({ events, runText, cursor })`: a pure function of the session log and the run logs it names, up to a session-log seq, giving the labels strip, the case clock (simulated), the dip's state and figures from its trigger record, a run's progress (tools in order, calls left, cost so far; no model text), the notice inbox and the masked customer outbox. `e1/view-html.mjs`, `viewHtml(view)`: the same view as escaped HTML that fits 390 px. A run log mid-write is cut at its last whole line; a broken one renders as broken, never throws.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Built from a live code-policy session on a development case: every figure on the view equals its record field.
- [x] The view of the whole log at cursor k equals the view of the log cut at k, for every k.
- [x] A canary placed in a run log's model reply never appears in the view; a broken run log renders "breaks at seq N".
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
