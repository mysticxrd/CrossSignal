# 20b: A rerun after a kill starts only unfinished runs

**Slice of:** 20: A batch runner that never runs a run twice

**What to build:** Fix F5's second half, under decision `restart`. Where 20a refuses with `batch_unfinished`, the rerun settles each run instead: an unclosed log is closed `crashed` by `closeCrashed` (the batch lock keeps two closers apart, so taking a dead writer's lock is safe) and restarted as `<run id>-a2` with `restart_of: {run_id, head}`; a void first attempt with no restart is restarted the same way; a run id claimed in the ledger with no log, or a log with no whole line (killed between the claim and the header), is restarted with `restart_of.head` all zeros, since nothing was sent; an unclosed, void, crashed or claimed-but-unlogged restart makes the case `not_scored`; a log killed between its stamp and `closed` keeps its stamp's status; a chain broken before its last line, or bytes after a `closed` line, refuses the batch (`batch_broken_log`) with nothing touched; a run still open after closing refuses (`batch_unsettled`); a live writer's log is never taken (`run_locked`). `runCase` gains a start at attempt 2 with a given `restart_of`. A crashed run is never resumed: the batch never calls `resume()`, so a refused `execute()` (PR 93's open item) is not reachable from a batch. `killedAt` becomes a wrapper over `killedWhen(script, args)`, which the batch's kill tests use.

**Blocked by:** 20a: One batch at a time, with fixed run ids

**Status:** done

- [x] A batch killed at a send (`killedAt`) and rerun starts exactly the runs whose logs were not closed, counted from the logs; the killed log closes `crashed` and its restart's `restart_of.head` is that log's head.
- [x] A log killed after its decision is restarted, never resumed.
- [x] Batch run-log settlements equal the ledger's: on the stub provider, with settled spend above zero, every ledger row matches a `send_attempt` line, or an intent the `closed` line names as dangling.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
