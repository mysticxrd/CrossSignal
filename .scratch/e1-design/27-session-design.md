# Ticket 27: the session log, its dips and notices

Settled 2026-12-07 ("build"). Section 8 decisions 4-6, 9, 10 and 12, with section 5's two notices. No UI: ticket 28
renders what this writes.

## Control flow

1. `openSession({ dir, world, start, lockPath, investigate, watch })` takes the global batch lock (`batch-lock`),
   writes or re-reads the `session.jsonl` header and opens one case clock at `start` for the whole session
   (`shared-clock`), running to the world's last record rather than 7 days after `start` (`world-end-clock`:
   `openCaseClock` takes an optional later horizon; a run's own clock is unchanged), and, from 27b, one simulator
   journal (`one-world`).
2. `advance('1h' | '6h' | 'next_event')` is the only control that moves the clock. It stops at the first due event (`stop-at-event`): a crossing that opens a dip, a re-arm, a re-check timer, a watch end, 6 h
   before expiry or an expiry. One `clock_advance { at, to, by }` line. Approval timers use the exact case-clock second while crossings
   and re-arms stay on store hours (`exact-deadlines`).
3. At that hour: an armed store with no open dip whose trigger crosses gets `trigger` (the trigger record) and
   `dip_opened`, and an investigation starts; crossings inside an open dip do nothing; a closed dip whose trailing
   24 h is back within 10% gets `dip_rearmed`.
4. An investigation (one `runCase`, its void restart included, `cap-investigations`) is `run_started` before and
   `run_closed { runs: [{ run_id, status, head }], outcome }` after, so each run log's head is bound into the
   session's chain. Run ids are `<session>-d<dip>-i<n>`.
5. After it: a fail status, `not_scored` or `not_admitted` sends the urgent failure notice and closes the dip
   `failed`; no cause (quiet) and wait (quiet, `recheck_set`) are approved by the fixed rule; a fix sends the urgent
   proposal notice carrying the priced proposal (`priced-in-notice`).
6. The merchant approves (execute, verify; completed sends nothing, partially applied or `mismatch` is urgent, and
   the watch runs either way, `watch-unlanded`) or rejects (closes `rejected`). Code's own no for expiry closes
   `expired` (`code-lapse`); any other code no sends the failure notice and closes `failed` (`blocked-fails`).
   If an operation's reply is lost and the store cannot confirm it, the run closes crashed with the open intent.
   The session sends the urgent notice and watches without retrying the operation.
   The session writes the price once in the run log and requires the same priced hash on a merchant decision (`price-once`).
   `fix_finished` binds the final run-log head, with the decision and verification, at a session cursor.
7. Timers: 6 h before expiry (urgent, skipped when the proposal lives under 6 h); expiry (urgent, closes
   `expired`; born expired at once). If the clock ends before the expiry, code declines with `clock_ended` and sends
   the failure notice (`horizon-decision`). Re-check (a fresh run if the trigger still crosses, `persist-crosses`, else the
   watch from `recheck_at`); watch end (`SessionWatch.stamp`: resolved or uncertain is quiet and closes `watch`;
   reopened starts a fresh run with no notice).
8. A 4th investigation, or one that would start after the world's last possible "now" (`late-fails`), sends the
   failure notice instead (`cap-is-failure`) and closes `run_cap` or `failed`.

Dip states: armed → open (investigating, awaiting decision, executing, waiting for a re-check, watching) → closed
(`watch` | `rejected` | `expired` | `failed` | `run_cap`) → armed again at `dip_rearmed`.

## Restart after a kill

On reopen, the next advance settles an interrupted investigation before moving the clock (`restart-on-open`).
The original `run_started` still counts once. Code closes an interrupted attempt and uses the one ticket 16 retry.
A claimed id counts even when there is no complete header. A retry uses the last durable case-clock second within
the original investigation horizon (`durable-clock`).

A pending fix reopens on the price head already named by the session (`keep-price`). Its notice and timers keep
their original case-clock times. A price written before `run_closed` is also recovered, and the session writes the
proposal notice at its original case-clock time. If the run already has a decision, recovery records the run's
outcome and preserves the existing operations.

## Notices

Urgent when the merchant has something to decide or do: proposal ready, 6 h before expiry, failed, expired,
partially applied or mismatch. Quiet when a question is answered: no cause, wait, watch resolved or uncertain. None:
execution completed, reopened. Every notice line stores its template, figures from records and rendered text
(`store-text`), with `channel: simulated_inbox`, `sent: false`, `planned: whatsapp`: nothing is ever sent. Notices
live only in the session log (`runlog-notice` would also copy them into the run log). Customer updates appear in a
masked outbox derived from run logs, "customer of order #N" (`mask-order`). The outbox reads landed or reconciled notify operations at the finished run's cursor and omits
operations contradicted by verification.

## The watch seam

`SessionWatch { name, dueAt(from), stamp({ from, now, horizon, backend, calendar }) -> { fixed, reason, windows } }`.
Tests use `stubWatch`. 22a merged `watchResult` before 27b, so 27b ships `SESSION_WATCH` (`e1/session-watch.mjs`), an
adapter that runs 22a's watch on a clock view pinned to the session's hour, leaving 22's files untouched
(`watch-adapter`; the alternative, `watch-seam`, waits for 22 to export a session watch). A proposal with no effects
is closed in its run by the fixed rule with no watch inside the run (`finishProposed({ watch: false })`); the session
watches it after the clock moves by hand.

## Slices

- 27a: The session log opens and re-arms dips on the case clock.
- 27b: No cause, wait and the watch close a dip.
- 27c: A fix waits for the merchant's yes, no or expiry.
- 27d: A session starts again after a kill.

## Overrule in a word

`persist-crosses` (owner's decision; alternatives `persist-unarmed`, `recheck-always`) · `separate-log` ·
`batch-lock` · `shared-clock` (`follow-run`) · `world-end-clock` · `stop-at-event` (`jump-over`) · `one-world` · `priced-in-notice` ·
`code-lapse` · `cap-investigations` (`cap-logs`) · `cap-is-failure` · `blocked-fails` (`blocked-reruns`) ·
`watch-unlanded` (`close-unlanded`) · `late-fails` · `store-text` · `mask-order` · `watch-seam` · `runlog-notice`.
