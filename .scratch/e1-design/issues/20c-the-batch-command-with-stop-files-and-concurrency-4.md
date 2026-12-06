# 20c: The batch command, with stop files and concurrency 4

**Slice of:** 20: A batch runner that never runs a run twice

**What to build:** `npm run e1:batch`: runs a batch of development cases with code policies or the stub provider (`--live` refuses until the owner asks for a paid batch), logs under `outputs/e1-runlogs/<batch>/`, the batch lock beside the shared ledger in the git common folder. The batch's executor reads the switch and each run's stop from `outputs/e1-runlogs/<batch>/controls/` through `fileControls`, given the run log's own header, so a restart honours a stop under its own id or under `restart_of.run_id` (`file-controls`; `verify:e1` keeps `NO_CONTROLS`). The runner creates the controls folder at start, so one missing later reads as unreadable and halts. Runs go at most the preregistered concurrency limit (4) at a time.

**Blocked by:** 20b: A rerun after a kill starts only unfinished runs

**Status:** ready-for-agent

- [ ] A `stop-<run id>` file halts that run's execution with a `stop` line; the switch file halts every run; a deleted controls folder halts as unreadable.
- [ ] No more than 4 runs are ever in flight.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
