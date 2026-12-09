# 33b: `--live` runs a capped batch on the shared ledger

**Slice of:** 33: Development batch 1 on DeepSeek

**What to build:** `npm run e1:batch -- --live --batch <name> --max-usd <usd>` runs the batch on DeepSeek V4.1 Flash through the E1 provider with `AGENT_PROMPT`, the key from the environment or `.env` (never printed), the shared ledger at `order-recovery/spend.json`'s ceiling, and one unpaid catalog check first. Admission also refuses a run once the batch's own logged spend plus (in flight + 1) x $0.50 would pass `--max-usd` (decision `batch-cap`). `--estimate` prints the runs still to run, their worst case, the cap and what the ceiling leaves, and sends nothing.

**Blocked by:** 33a: The agent's prompt, rung 0

**Status:** ready-for-agent

- [ ] A stub-fetch live batch writes ledger rows equal to its logs' `send_attempt` lines.
- [ ] A cap of 2 x $0.50 admits 2 runs and leaves the third `not_admitted`; a restart after a kill counts the spend already logged.
- [ ] A missing key and a catalog mismatch each refuse with nothing claimed; `--estimate` sends nothing.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
