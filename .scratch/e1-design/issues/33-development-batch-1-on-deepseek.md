# 33: Development batch 1 on DeepSeek

**What to build:** `npm run e1:batch -- --live` runs the 16 development cases x 3 on DeepSeek V4.1 Flash on Nebius, on the shared ledger, under a batch cap, and the paid batch 1 runs on the owner's word.

**Design:** `.scratch/e1-design/33-batch-1-design.md`

**Slices** (one ticket and one PR each, each built on `origin/main`): 33a: The agent's prompt, rung 0 · 33b: `--live` runs a capped batch on the shared ledger · 33c: Live logs replay and reconcile with the ledger.

**Blocked by:** 20: A batch runner that never runs a run twice

**Status:** ready-for-agent

- [ ] Batch 1's worst case is shown to the owner before anything is sent.
- [ ] Every run's status, the ledger's settled spend, and every void or crashed run with its restart are reported.
- [ ] `npm test` and `npm run lint` pass.
