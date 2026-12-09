# 33: Development batch 1 on DeepSeek

**What to build:** `npm run e1:batch -- --live` runs the 16 development cases x 3 on DeepSeek V4.1 Flash on Nebius, on the shared ledger, under a batch cap, and the paid batch 1 runs on the owner's word.

**Design:** `.scratch/e1-design/33-batch-1-design.md`

**Slices** (one ticket and one PR each, each built on `origin/main`): 33a: The agent's prompt, rung 0 · 33b: `--live` runs a capped batch on the shared ledger · 33c: Live logs replay and reconcile with the ledger.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** done

- [x] Batch 1's worst case is shown to the owner before anything is sent.
- [x] Every run's status, the ledger's settled spend, and every void or crashed run with its restart are reported.
- [x] `npm test` and `npm run lint` pass.

**Result** (run 2026-12-09 19:12 UTC, one start, the PR that closes this ticket has the full report): 48 of 48 runs
closed scored; 2 void on Nebius HTTP 529, both restarted and proposed. Ledger: $1.643580 settled, $0.059581 held
unsettled (the two 529 reservations), logs equal to the ledger on 570 rows. 19/48 passes, pass^3 2/16 beside the
checklist's 14/16. Every run spent about all 30 calls before proposing; 9 ended `malformed_proposal`, each on a text
field over its length limit (the summary's 1,000 characters in 7).
