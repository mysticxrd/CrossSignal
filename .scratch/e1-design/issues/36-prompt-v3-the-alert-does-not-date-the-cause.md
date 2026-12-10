# 36: Prompt v3: the alert does not date the cause

**Design:** `.scratch/e1-design/35-38-fixes-design.md`

**What to build:** one line under "The alert" in `e1/prompt.mjs`: "The alert looks at those 24 hours only; it does not say when the change began." A fact about the alert, never a hint about records. dev-09's runs listed orders only for the alert's 24 hours and missed the 21 stuck orders before them. Prompt and harness versions move; prompt v2 never ran on the model, so it needs no frozen copy. The experiment log gets fix 2 with its dev-2 rule.

**Blocked by:** None - can start immediately

**Status:** done

- [x] The prompt holds the line; the leak, banned-word and prompt tests pass.
- [x] Every dev-1 log replays with the same status as before (local logs, reported in the PR).
- [x] `reports/e1/experiment-log.md` holds fix 2: on dev-09, mark-paid covers at least 90% of the key's recoverable orders in at least 2 of 3 runs, each reading an order older than the cause; dev-10, the control, stays at 2 of 3 or better.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
