# 22a: The watch stamps fixed

**Slice of:** 22: Watch, realised rupees and the confusion table

**What to build:** Section 6 decision 4, as section 8 decision 8 amends it (`e1/watch.mjs`). After the verifier, a proposed run whose operations landed as verified, or had none to land, is watched: its case clock moves to 48 h past the watch's start (the clock after execution, or a wait's `recheck_at`), the orders are read once through the raw backend, and store revenue by `paid_at` in each 24 h window is compared with the same hours of the latest 3 earlier weeks that miss the sale week and start at or after the store's first order (`history-start`). Resolved when neither window is more than 10% below (`below-only`), reopened when window 2 is 25% or more below, else uncertain; uncertain too when a window touches the sale (`any-overlap`), has under 2 clean weeks, or runs past the case's horizon. The two windows are `watch_window` events, the verdict is the stamp's fixed, and its reason is derived from the windows, never stored (`reason-in-events`). The calendar is handed in as merchant data (`calendar-arg`); the watch reads no key and no simulator internals. A run not approved, or with an open intent, keeps fixed not run under the landed tier's reason (`watch-approved-only`). No change to the run-log format, the grader, the keys, the world version or the scoreboard.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** done

- [x] The post-sale no-cause case: the oracle's "no cause" is watched against weeks that skip exactly the sale's, and is never reopened.
- [x] The trigger keeps the sale: the case's dip crosses against the week before and would not against the sale-skipping baseline.
- [x] The webhook control (`control-webhook`, cause from the sale's end): a wrong "no cause" is reopened, the oracle's fix is not.
- [x] A watch past the horizon reads nothing and is uncertain; a week before the first order is no baseline week; the 10% and 25% lines are inclusive, in whole paise.
- [x] An import walk bars the watch from the executor, pricing, the key, the grader and the simulator.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
