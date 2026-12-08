# Ticket 28: the live lab, the renderer and the approval card

Settled 2026-12-08 ("build"). Section 8 decisions 9, 11, 12, 14 and 15, with section 5 decision 11's card. The owner
took `baseline-event`, which adds one session-log event type (`baseline`) in 28f.

## Control flow

1. `npm run e1:lab -- --case dev-07 [--policy checklist] [--session <id>]` (`scripts/e1-lab.mjs`) builds the
   development case's world as `scripts/e1-batch.mjs` does and opens `openSession` under `outputs/e1-lab/<session>/`,
   with `codeInvestigator` on a ledger of its own at a ceiling of zero, `fileControls` for stops and the shared batch
   lock. It listens on 127.0.0.1 only.
2. `GET /` reads `session.jsonl` and every run log it names, each cut at its last whole line, and renders
   `viewHtml(sessionView({ events, runText, cursor }))`. Plain HTML, no build step.
3. `POST /advance` (1h, 6h, next event) starts `session.advance` in the background and redirects to `/`; while an
   action runs the page refreshes once a second (`poll-1s`), so a model run would show its progress live. The action's
   error, if any, is kept and shown.
4. `POST /decide` passes `runId`, `pricedHash` (the notice's figures), approve or reject and each confirmed
   escalation to `session.decideFix`, which makes every check. `POST /stop` writes `controls/stop-<runId>`.
5. A replay is the same `sessionView` at a cursor below the last seq (tickets 29-30).

## Screens (390 px)

| Screen | Shows | From |
|---|---|---|
| Strip | simulated / built / planned; "Razorpay and WooCommerce don't send revenue-dip alerts; this trigger is CrossSignal's" | fixed text |
| Status | case clock (simulated); dip n and its state; the dip, gap and comparison | `sessionState(events ≤ cursor)`, the `trigger` record |
| Progress | during a run: tools in order, calls left, cost so far; no model text | run log `call_intent.tool`, `countCalls`, `settled_micros` |
| Inbox | notices newest first, urgent marked; "Nothing is sent · planned: WhatsApp" | `inbox(events, cursor)` |
| Card | end state first; cause and the agent's summary, labelled; cited records with "not read"; flags; asks; case time left; approve/reject with a box per escalation | `proposal_ready.figures.priced`, run log `proposal`, `seenRefs`, `dip.investigations` |
| Execution | a row per operation and its outcome; Stop | run log `op_intent`, `op_outcome`, `stop`, `resume` |
| Stamp | three tiers, "Checked by re-reading Razorpay and WooCommerce, without knowing the right answer" | run log `stamp`, session `watch_stamp` |
| Customer outbox | "customer of order #N", template, not sent | `customerOutbox(events, …, cursor)` |

Never shown: pass, the answer key or reasoning. The record and derived panes are desktop and wait (`desktop-panes-later`).

## State

All on disk under `outputs/e1-lab/<session>/`: `session.jsonl`, `runs/*.jsonl`, `world.sim.jsonl`, `ledger.sqlite`,
`controls/`. Only the server's memory holds the open session, the busy flag and the last error; a restart reopens on the
log (27d). The page holds none.

## Failure cases

- A log append fails: the action throws, the page shows the error and "restart the lab"; it never shows an unwritten step.
- The same action twice: `exclusive` refuses while busy, then `decideFix` refuses "no longer awaiting a decision"; a
  stale tab is refused "priced proposal changed"; a second lab process meets the batch lock.
- A run log mid-write or broken: cut at the last newline; a broken chain renders "run log breaks at seq N", never throws.
- Many viewers: each render re-reads and re-verifies every log, so CPU breaks first; the fix is a cache by (path,
  size). Public replays are static.

## Rejected

`state-view` (render the session's memory): quicker live, but the public replay has only logs and two paths drift.
From logs, "the replay equals what the merchant saw" is a test: the view of the whole log at cursor k equals the view
of the log cut at k. `react-lab` (Vite + React as the Case lab): a build step and no plain `node --test`.

## Slices

- 28a: The renderer shows a session up to a cursor.
- 28b: The approval card, end state first.
- 28c: `npm run e1:lab` drives a session from the browser.
- 28d: Execution rows, the stop and the stamp.
- 28e: The lookalike flag from what the run read.
- 28f: The checklist baseline on the card (`baseline-event`).

## Overrule in a word

Owner's: `baseline-event` (alternatives `baseline-unbound`, `no-baseline`). Mine: `html-string` (`react-lab`) ·
`logs-only` (`state-view`) · `session-cursor` · `poll-1s` (`sse`) · `wall-beside` · `policy-checklist` ·
`agent-text-labelled` · `lookalike-from-reads` · `stop-file` · `case-time-countdown` · `desktop-panes-later`.
