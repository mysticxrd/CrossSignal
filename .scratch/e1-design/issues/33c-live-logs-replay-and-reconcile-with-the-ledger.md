# 33c: Live logs replay and reconcile with the ledger

**Slice of:** 33: Development batch 1 on DeepSeek

**What to build:** `npm run e1:replay -- --check` and the batch command's closing check accept a log pinned to the DeepSeek card and `AGENT_PROMPT`, replaying it from its recorded answers with no send (the replay's own ledger takes any amount). At the end of a live batch the command reconciles every `send_attempt` line with the shared ledger's row for (run, send x 10 + attempt) and prints each run's status and settled cost; a mismatch exits 1 (decision `reconcile-exit`).

**Blocked by:** 33b: `--live` runs a capped batch on the shared ledger

**Status:** ready-for-agent

- [ ] A stub-DeepSeek batch's logs replay `reproduced`, byte for byte, with nothing sent.
- [ ] A ledger row changed after the batch makes the reconciliation exit 1 naming the row.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
