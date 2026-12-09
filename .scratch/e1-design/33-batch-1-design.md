# Ticket 33 design: development batch 1 on DeepSeek

The owner approved this design with "build" on 2026-12-09. It wires `npm run e1:batch -- --live` (refused at
`scripts/e1-batch.mjs:35` until now) so development batch 1 runs DeepSeek V4.1 Flash on Nebius through the E1
provider, on the shared ledger, under ticket 20's lock, admission and restart rules.

## Found while reading

- No agent system prompt existed. Code batches pass a placeholder (`scripts/e1-replay.mjs` `batchSystem`); section 4
  decision 8 says what the prompt holds, and no ticket wrote it. It is slice 33a.
- `checkLog` refuses any card but a code policy's, and a replay's ledger has a ceiling of zero, so a priced card's
  first send would be refused though a replay sends nothing. It is slice 33c.
- The shared ledger stood at $0.246282 used of $25, nothing unsettled, on 2026-12-09.

## Control flow: `npm run e1:batch -- --live --batch dev-1 --max-usd 6`

1. Parse. `--live` swaps the method for the model: card `deepseek-v4.1-flash-1017`, system `AGENT_PROMPT`
   (`e1/prompt.mjs`), `fetchFor` gives `globalThis.fetch`; `--method` with `--live` is refused.
2. Key from the environment, else `.env` at the checkout root; missing is `provider_key_unavailable` before any claim.
   Never printed.
3. Ledger: the shared `crosssignal-order-model-budget.sqlite` in the git common folder at `spendCeilingMicros()`.
4. `checkCatalog` once, unpaid; a model or price the card doesn't match refuses the batch with nothing claimed.
5. `runBatch` unchanged: lock, pin (the DeepSeek card and the real prompt's harness version), crash closing, skip,
   one restart; 4 in flight.
6. Each run: admission, header, `runLoop`. The loop ends at a valid `propose`, or a forced one at 30 calls or when the
   run's money left is below two of the next send's reservations. Whatever the model proposes is its answer, graded
   afterwards.
7. Admission checks the lifetime ceiling covers (in flight + 1) x $0.50 and (decision `batch-cap`) that the batch's own
   logged spend plus (in flight + 1) x $0.50 stays within `--max-usd`.
8. After: one line per run (status, settled cost), the run logs reconciled with the ledger row by row, every log
   replayed; a mismatch exits 1 and changes nothing written.

## State

| What | Where | Written by | After a kill |
|---|---|---|---|
| Run logs, journals, `batch.json`, `controls/` | `outputs/e1-runlogs/dev-1/` in the home checkout | runner, loop, executor | kept; open logs closed `crashed`, restarted once |
| Spend | shared SQLite ledger, git common folder | `sendE1`, `Admission` | kept; an unsettled reservation stays counted |
| Batch lock | `crosssignal-e1-batch-lock.sqlite`, git common folder | runner | freed by the OS |
| Runs in flight, catalog answer | memory | runner | lost, rebuilt from the logs |

## Failure cases

- Answer arrives, a write fails: the log is written before the ledger settles; a failed settle voids the run
  `ledger_unavailable` with the reservation still counted; a failed log write crashes the run, closed and restarted.
- Same batch twice: the OS lock refuses (`batch_locked`); fixed run ids; the ledger refuses a second claim.
- Malformed: model arguments get a refusal note; a malformed proposal one retry, then `malformed_proposal`; a
  malformed provider answer voids `provider_unavailable`, citing every attempt.
- 100 or 1,000 at once: the lock and the limit hold a machine to 4; past that admission refuses first, then Nebius
  429s void runs after 3 attempts, then the one-writer ledger's 5 s wait voids runs `ledger_unavailable`.

## Rejected

A priced own ledger per batch (the code batches' pattern at a nonzero ceiling): spend would leave the lifetime
count, so another worktree's probe could spend the same dollars and the two together pass $25.

## Decision: what stops a runaway batch (owner: build, so `batch-cap`)

- **`batch-cap`** (built): `--max-usd`, required with `--live`, checked in admission from the batch's own logged
  spend; $6 for batch 1 ($3.54 planning plus headroom). Tests: a cap of 2 x $0.50 admits 2 and leaves the third
  `not_admitted`; a restart after a kill counts the spend already logged; a run in flight's open reservation counts.
- `ceiling-only`: the $25 lifetime ceiling alone; worst case $24.00 of $24.75 left.
- `canary`: a one-run batch first; catches wiring bugs, not a cost drift over 48 runs.

Settled, overrule in a word: `home-run` · `catalog-once` · `prompt-module` · `key-dotenv` · `replay-live` ·
`reconcile-exit` · `new-ticket-33`.

## Proof bars, set before any run

| Bar | Another cause that moves it | What tells them apart |
|---|---|---|
| Every planned run closes with a status; void at most 5% after restarts | a Nebius outage vs a request bug of ours | `send_attempt.http_status`: 429/5xx the provider, 400 ours |
| Settled at most $3.54 (expected about $1.01); logs equal the ledger to the micro | runs cheap because they end early on thin evidence | calls per run, cached share, cost per pass^3 case |
| `finish_reason: length` on at most 1 send in 100 (else the cap goes to 16,384) | long reasoning vs long arguments | reasoning tokens vs output tokens per send |
| pass^3 and passes reported, not gated, beside the checklist's 14/16 | a shallow agent that proposes early and gets lucky | thin share, rows read vs available, data left unread, rows cited |

Batch 1 is rung 0 as built, run for error analysis; the 90% development bar applies before sealing.

## Slices

33a: The agent's prompt, rung 0 · 33b: `--live` runs a capped batch on the shared ledger · 33c: Live logs replay
and reconcile with the ledger. Batch 1 runs from the home checkout after 33c merges, on the owner's "run batch 1".
