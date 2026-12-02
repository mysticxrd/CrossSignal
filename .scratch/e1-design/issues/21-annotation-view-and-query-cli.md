# 21: Annotation view and query CLI

**What to build:** The owner reads a batch's runs on a plain page and writes annotations from the command line; the same CLI queries runs. The hotkey view (section 7 decision 18) is built only if batch 1's reading averages over 5 minutes a log, and only once ticket 28's renderer exists.

**Blocked by:** 20: A batch runner that never runs a run twice. Development batch 1 runs first, on the owner's word.

**Status:** ready-for-agent

- [ ] `node scripts/e1-runlogs.mjs <batch> --read` writes one static page per batch, failing runs first: per run its header, turns, labelled reasoning, calls and results as the model saw them, proposal, decision and grade.
- [ ] `node scripts/e1-runlogs.mjs annotate <run_id> --step <investigation step> [--mode <label>] [--faithful yes|no] [--note <text>]` appends to `reports/e1/annotations-<batch>.jsonl`, keyed by `(run_id, head)`; a later line for the same key wins.
- [ ] Annotations round-trip.
- [ ] `node scripts/e1-runlogs.mjs <batch>` filters by status, failing part, failure mode, tool or case.
- [ ] `npm test` and `npm run lint` pass.
