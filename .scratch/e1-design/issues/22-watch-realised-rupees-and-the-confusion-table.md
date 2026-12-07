# 22: Watch, realised rupees and the confusion table

**What to build:** The 48-hour watch stamps fixed, realised rupees are computed, and batches report a confusion table.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`): 22a: The watch stamps fixed · 22b: Realised rupees and their gap · 22c: The confusion table.

**Design** (owner said build 2026-12-07; handles `in-run`, `control-fixture`, `below-only`, `any-overlap`, `history-start`, `reason-in-events`, `calendar-arg`, `watch-approved-only`, `realised-zero`, `report-flag`): in eval runs the watch ends inside the run, before the stamp, since the case clock moves only in code; the demo's watch ends after the run closes and is the session log's `watch_stamp { run_id, run_head, fixed, windows }` (ticket 27 adopts it). The 16 hold the post-sale no-cause case (dev-03, dev-04) but no webhook control: that is a fixture outside the 16 (seed `control-webhook`, cause from the sale's end), since putting it inside means a new draw for dev-10 (keys and scoreboard; `redraw-dev-10`). Owner, 2026-12-07: the fixture stands, and 22c adds fixed and realised to the scoreboard's rows. The table counts pass (the grader on the run log and key) against the stamp's fixed, one row per scored run.

- [ ] The post-sale proof case and the webhook control case behave as section 6 says.
- [ ] `npm test` and `npm run lint` pass.
