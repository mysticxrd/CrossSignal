# 20a: One batch at a time, with fixed run ids

**Slice of:** 20: A batch runner that never runs a run twice

**What to build:** Fix F5's first half (`e1/batch.mjs`). One batch runner runs at a time, under a lock the operating system holds for it: an exclusive SQLite transaction kept open for the batch's life, freed when the process ends, killed or not (`os-lock`); one lock covers every batch, so admission's count of runs in flight is the whole machine's (`global-lock`). A lock that cannot be taken means nothing runs: `batch_locked` when another runner holds it, `batch_lock_unavailable` for anything else. A run's id is `<case>-r<repeat>-<hash>`, the hash of (batch, case, repeat, harness version); the harness version hashes the prompt, the toolset and every loop setting (caps, the notes the model reads, the tools that must be alone). The first start pins the batch (`batch.json`: harness version, world version, price card, case list, repeats) and a start that differs is refused (`pin-harness`). Every planned run is checked before any starts: a closed run is skipped; an unclosed, empty or broken log, a void or crashed first attempt with no restart, or a run id the ledger holds with no log refuses the batch (`batch_unfinished`), for 20b to settle. A proposed run is closed by `finishProposed` (`e1/finish.mjs`), moved out of `codeRun` so a code run and a batch close it the same way (`shared-finish`). Stops and the switch stay off here (20c reads them from files).

**Blocked by:** 16: Admission, void restarts and the forced-proposal budget; 19: The verifier stamps landed, and `verify:e1`

**Status:** done

- [x] Two runners started on the same batch at once: one gives `batch_locked` and the other closes every planned run, each claimed once in the ledger.
- [x] A lock path that cannot be opened runs nothing and claims nothing.
- [x] A second start after the first finishes starts no run, claims nothing and writes no log byte.
- [x] A start under another harness, card, case list or repeat count is refused; a run not plainly done refuses the batch before any run starts.
- [x] `verify:e1` still matches all 16 cases.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
