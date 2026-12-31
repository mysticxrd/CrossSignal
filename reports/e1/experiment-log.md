# E1 experiment log

Each rung-0 fix (harness ladder, decision 1): the failure seen in development run logs, the change, and its decision
rule, written before the batch that measures it. Development cases only. Rung 0 freezes when development batch 2 ends.

## Fix 1: prompt version 2 (ticket 34)

**Seen in dev-1** (2026-12-10, prompt version `3a04cffda019`, harness `e5242c71dda9`, 48 runs):
- 36 of 48 runs had a propose refused for a text limit; all 9 `malformed_proposal` runs were two such refusals in a
  row. The limits were in the propose schema only. First tries overran by up to 31% (summary 1,311 of 1,000); retries
  aimed at the limit and landed just over it (1,001 to 1,126). Two runs failed on a second field already over on the
  first try, since a refusal names only the first.
- No run called `wait` (0 in 48); proposals came with 0 to 4 calls left, and 9 runs were forced at the 30-call cap.
  Both delayed-webhook cases, whose right proposal is to wait, failed 6 of 6.
- On #670 (dev-05, dev-06) all 6 proposals captured 30-34 orders but marked 17-18 paid; the prompt did not state the
  executor's `capture_without_mark_paid` refusal.

**Change:** prompt only (`e1/prompt.mjs`, version `caa8f913955f`, harness `fe0419ddf36f`). Each text limit with an aim
at 70% of it; mend every field over its limit after a refusal; no call need be kept for propose; keep at least 6 calls for a wait
and one reply of reads; the capture refusal and that mark-paid leaves a processing order as it is. Toolset, loop
settings, world, grader and policy versions unchanged.

**Decision rule** (development batch dev-2, 16 cases x 3, set before it runs). The fix is kept if all hold:
- `malformed_proposal` at most 1 of 48 (9 in dev-1), and runs with any length refusal at most 8 of 48 (36);
- a wait in at least 3 of the 6 dev-11/dev-12 runs, and in at most 2 of the 12 dev-05 to dev-08 runs;
- on #670, the capture targets within the mark-paid targets in at least 5 of 6 runs (0 of 6), guard catches at most 1;
- pass^3 at least 2 of 16 (a guard: a fix that lowers it is dropped), and the thin-pass share at most 10%.

Passes are expected to rise from 19 of 48 to at least 25, mostly in dev-1's malformed cases (dev-02, 03, 07, 08, 13);
a rise elsewhere reads as noise or the wait line. Calls per run under 24 would mean the shorter text came from reading
less, not from the limits.

**Result:** dropped by the rule. dev-2 ran 2026-12-10 (DeepSeek V4.1 Flash on Nebius, prompt `e8122c5756d8`, harness
`e143dcbebf99`, grader `888e6189191f`, world `e1-world-14`, one start, $6 cap). 42 of 48 runs scored; 6 have no
counting log, both attempts void on provider timeouts (dev-05 r2, dev-11 r2, dev-12 r2 and r3, dev-13 r3, dev-14 r1).
- `malformed_proposal` 7 of 48 (bar at most 1; dev-1 9): failed. Runs with a length refusal 28 of 48 (bar at most 8;
  dev-1 36): failed. Every malformed run had a length refusal on `summary`: 4 were two in a row, 3 paired one with
  another refusal (a `recheck_at` in the past, a missing summary, an order both asked about and targeted).
- A wait in 0 of the 6 dev-11/dev-12 runs (bar at least 3; dev-1 0): failed. Only 3 of the 6 had a counting log, so
  the bar was out of reach after the voids, but none of the 3 waited either; dev-11 r1 and dev-12 r1 captured, marked
  paid and re-enabled a webhook that was on. Waits in dev-05 to dev-08: 0 of 12 (bar at most 2): held. The one wait
  in the batch was dev-13 r1.
- #670 capture targets within mark-paid targets in 3 of 6 runs (bar at least 5; dev-1 0 of 6): failed. All 3
  proposals held (17 of 17, 18 of 18, 18 of 18); the other 3 runs proposed nothing (dev-05 r1 `no_action`, dev-05 r2
  no counting log, dev-06 r1 `run_timeout`). Guard catches 0 (bar at most 1): held.
- pass^3 5 of 16 (dev-01, 02, 04, 07, 15; bar at least 2; dev-1 2): held. Thin passes 1 of 23 (4%; bar at most 10%):
  held.

Passes 23 of 48 (dev-1 19; predicted at least 25). Unsafe 0 (dev-1 6). Calls per run 28.7 on average, 25 to 30, so the
shorter text did not come from reading less. Of the malformed cases the prediction named (dev-02, 03, 07, 08, 13),
dev-02 and dev-07 passed 3 of 3; dev-03, 08 and 13 each still lost a run to `malformed_proposal`, as did dev-10, 11,
14 and 16.

## Fix 2: prompt version 3 (ticket 36)

**Seen in dev-1** (the same batch as fix 1):
- dev-09 (`webhook_disabled`) was `rupees_off` in 3 of 3 runs. The webhook went off 43.8 h before the alert. Every run
  listed WooCommerce orders only for the alert's 24 hours, found the 22 stuck orders there and marked them all paid
  rightly, and never saw the 21 older ones (10505-10565).
- The prompt says what the alert measures, not that a change can begin before the 24 hours it measures.

**Change:** prompt only (`e1/prompt.mjs`, version `e8122c5756d8`, harness `ba4df546d7e6`). One line in "The alert":
"The alert looks at those 24 hours only; it does not say when the change began." It is a fact about the alert, never
a pointer to which records to read. Toolset, loop settings, world, grader and policy versions unchanged. Version 2
never ran on the model, so it has no frozen copy; dev-1's logs still replay under version 1 (until fix 3 moved the
toolset).

**Decision rule** (dev-2, set before it runs). The fix is kept if all hold:
- on dev-09, the case the line is for, the mark-paid targets cover at least 90% of the key's recoverable orders in at
  least 2 of 3 runs (dev-1: 0 of 3, 22 of 43 each);
- in each of those dev-09 runs, the earliest order read is older than the cause's start;
- on dev-10, the control, coverage does not fall: at least 2 of 3 runs at 90% or more (dev-1: 2 of 3, its third run
  `malformed_proposal`).

dev-10's cause began 15.5 h before its alert, inside the 24 hours, so the line should cost it nothing. It guards
against harm and never counts toward dev-09's bar: pooled, the two would pass the line on 1 of 3 dev-09 runs.

Coverage can also rise by chance (a run that happens to list wider). The count of order reads whose window spans over
24 hours tells the two apart: a rise the line caused comes with wider reads, one that came by chance does not.

**Measured together:** dev-2 now runs under this prompt (`e8122c5756d8`), not fix 1's `caa8f913955f`, so it measures
fixes 1 and 2 at once. Fix 1's rules and this one read different numbers, but a change in pass^3 or passes cannot be
split between them; a rise on dev-09 or dev-10 reads as this fix, not as fix 1's noise.

**Result:** dropped by the rule (dev-2, as in fix 1's result).
- dev-09 mark-paid coverage 22 of 43 in each of 3 runs (bar at least 90% in 2 of 3; dev-1 22 of 43 each): failed.
  All three named `webhook_disabled` rightly and failed on `rupees_off`, as in dev-1.
- Earliest order read older than the cause's start in 0 of 3 runs: failed. r1 and r2 listed only the alert's 24 hours
  (19.8 h after the cause began); r3 listed one more window back to 37 h before the alert, still 6.8 h after the
  cause began, and marked the same 22. Order reads whose window spans over 24 hours: 0 in all three, so the line did
  not widen what the runs read.
- dev-10, the control: coverage at 90% or more in 1 of 3 runs (bar at least 2; dev-1 2 of 3): failed. r1 marked
  19 of 19 but named `other` (plugin issue #661's signature) and captured; r2 `malformed_proposal`; r3 named `other`
  and marked 14 of 19. Whether the alert line pushed dev-10 toward #661 is not measured here.

## Fix 3: #670 accepts the rollback (tickets 37 and 38)

**Seen in dev-1** (the same batch as fix 1): all 6 #670 runs (dev-05, dev-06) captured, marked paid and rolled back
the deploy that installed plugin 4.8.8. The grader called each `mixed` (`wrong_kind`) with the rollback outside the
key's set (`write_outside_set`), though undoing the update stops the defect as updating past it does.

**Change:** ticket 37 let the world roll back the 4.8.8 deploy (world version unchanged). Ticket 38 added the kind
`roll_back_and_recover` (capture, mark paid, roll back) and the #670 keys' `also_accepted`, aimed at that deploy only
(ADR 0011). Toolset `fc815717bab1` to `b1e99244a4eb`, harness `ba4df546d7e6` to `e143dcbebf99`, grader `4158a99514de`
to `888e6189191f`. Prompt, loop settings, world and policy versions unchanged. dev-2 runs under harness `e143dcbebf99`.

**Decision rule:** none for dev-2; this is a grading change, proved offline. dev-1 regraded: the 6 #670 runs lose
`wrong_kind` and `write_outside_set` and keep `wrong_capture` (captures 30-34, mark-paids 17-18), so they still fail;
the other 42 scored runs and the 2 void logs grade byte for byte as before; `verify:e1` matches the scoreboard (oracle 16/16, checklist 14/16).
Fix 1's capture line targets the `wrong_capture` that remains.

**Result:** offline regrade done (ticket 38). dev-1's logs now replay as `harness_changed`, since the toolset moved.
In dev-2, 2 of the 3 #670 proposals rolled back deploy 1840000107 or 1840000103 with capture and mark-paid, graded
`roll_back_and_recover`, and passed (dev-05 r3, dev-06 r3); dev-06 r2 captured and marked paid without stopping the
defect (`wrong_kind`).

**dev-2 run record:** 48 planned runs, 61 logs (19 void attempts restarted, 6 runs void twice). Provider errors, key
hidden: `request_timeout` on 19 sends, one HTTP 529 "System is overloaded" (then a timeout), one HTTP 502 "Unable to
process request". Spend $2.603054 in the shared ledger: $1.868115 settled on the provider's usage, $0.734939 kept at
reservation for sends that got no answer; ledger $4.552497 of $25 used. Closing check: 38 logs reproduced, 23 logs
with a void or retried send `unreproducible` (no failure by design), 585 send attempts reconciled with 585 ledger
rows, 0 mismatched, 0 held.

## Fix 4: the proposal repair (tickets 39 and 40)

Not a rung-0 fix: rung 0 froze when dev-2 ended (harness ladder, decision 11). This is candidate A, batch 3's one
harness change, judged by the KEEP rule with `malformed_proposal` as its hypothesis metric (39-41 design).

**Seen in dev-2** (the run recorded under fix 1): 7 of 48 runs ended `malformed_proposal`, 7 of the 40 counting runs
that tried propose at least once; 28 of 48 had a length refusal on propose; every malformed run had a `summary`
refusal (limit 1,000). First tries overran by up to 57% (dev-14 r2, 1,570), retries landed 1-24% over. A refusal named
only the first broken rule, so dev-03 r3 (a past `recheck_at`) and dev-16 r3 (an order both asked about and targeted)
learned their second error on the last try. A shortener alone would have saved 5 of the 7; listing every failing field
covers the other 2.

**Change:** harness only (`e143dcbebf99` to `6c948dc45ba6`; prompt `e8122c5756d8` unchanged). Ticket 39: a refused
proposal lists every failing field with its overshoot (toolset). Ticket 40: a proposal refused for its summary's length
alone gets up to 3 shortener sends to the batch's model (prompt frozen in `e1/shorten.mjs`, aim 800, code accepts at
most 1,000 characters adding no number or record id); an accepted one is proposed in its place, with no proposal
attempt spent; after 3 failed tries the refusal goes back as before (loop settings). World, grader and policy
versions unchanged. dev-2's logs replay as `harness_changed`; byte-for-byte replay of dev-2 is at tag
`e1-harness-e143dcbebf99`. Ticket 41 reports the figures below (`e1/results.mjs`, the result block); dev-2 reads
0 shortened, 0 fallbacks, $0 shortener spend.

**Decision rule** (development batch dev-3, 16 cases x 3, set before it runs). The fix is kept if all hold:
- passes at least 23 of 48 (dev-2's; the KEEP rule);
- `malformed_proposal` at most 1, counted over the runs that tried propose at least once (dev-2 7 of 40), and no
  malformed run whose refusals were all text length;
- every accepted shortening at most 1,000 characters and adding no number or id (code-checked in each run), and
  shortener fallbacks at most 1 of all shortenings;
- calls per run 24 to 30 on average (dev-2 28.7) and thin passes at most 10% (dev-2 4%): rescued passes read as much as
  outright ones;
- measured cost per log, the agent's and the shortener's together, below dev-2's $0.0427 ($2.603054 over 61 logs),
  with the shortener's spend reported apart.

Other causes, read before crediting the fix: fewer malformed runs can come from fewer runs reaching propose (the
denominator above shows it); fewer shortenings can come from the model writing short itself, so first-try summary
lengths are compared with dev-2's (prompt unchanged, so they should match); dropped tokens per shortening are reported.

## Effort and model comparison (`.scratch/e1-effort-comparison/`)

Not a harness change: effort and model are pinned in `batch.json`, outside the harness version (harness ladder,
decision 8). Written on 2026-12-31, before any run. All arms: prompt version 3, harness `6c948dc45ba6`, the 16
development cases x 3, the summary shortener at low effort on the arm's own model.

| Batch | Model | Effort | Cap |
|---|---|---|---|
| `dev-3` | DeepSeek V4.1 Flash 1017 | low | $5.00 |
| `dev-3-high` | DeepSeek V4.1 Flash 1017 | high | $6.50 |
| `dev-3-1214-high` | DeepSeek V4.1 Flash 1214 | high | $6.50 |

`dev-3` is also Fix 4's check, under the rule set there. The 1017 build Nebius serves changed after dev-2
(`…-tp2-e6e40bbc` to `…-tp2-9daa638d`), so dev-3 against dev-2 crosses that change as well as Fix 4's.

**Probe:** `probe-1017-high` and `probe-1214-high`, cases dev-01, 05, 09 and 13 once each, at most $2.50 per arm. The
full batches wait for the owner if, in either arm (`npm run e1:ops -- <folder> --probe`):
- the provider refuses a request (HTTP 400, 413 or 422);
- more than 10% of the agent's replies end at the 8,192-token limit;
- more than one of the four runs is not scored: its first attempt and its restart both closed void or crashed;
- the arm is projected past its cap: 48 x the mean spend per run, settled and held, plus the $2.00 admission keeps free.

Probe runs are never scored into the comparison. The probe, the three batches and any restart spend at most $14 together:
each start's `--max-usd` is its cap above or what is left of the $14, whichever is less.

**Decision rule:** two comparisons, 1017 low against 1017 high, then 1017 high against 1214 high. Each pairs the arms by
case on the share of the case's scored runs that passed (a case with no scored run in either arm is left out and named),
with the two-sided sign-flip test in `e1/stats.mjs` at 0.05, Holm-corrected over the two, and reads BETTER, WORSE or
INCONCLUSIVE. The investigator switches to an arm only if all hold:
- it reads BETTER;
- it has no more unsafe runs than the arm it is compared with;
- it still reads BETTER when every run without a score counts as a fail.

Otherwise the present setting stays. Moving to 1214 at high needs both comparisons to pass.

**What it can show:** simulated on 16 cases x 3, a gain of about 11 passes in 48 is found 57 to 73% of the time and one
of about 8 passes 33 to 49%. INCONCLUSIVE does not mean no difference.

**Other causes, reported per arm:** replies cut off at the token limit, run timeouts, runs not scored, and the served
builds. A gain or loss at high effort can come from the frozen caps as well as from better reasoning. Nebius serves 1214
at fp4 from eu-south1 and 1017 at fp8 from us-north1 (public catalog, 2026-12-31), so the second comparison is of two
Nebius offerings, not of the weights alone.

**Probe record** (2026-12-31 IST, operational figures only; results stay hidden until the owner's Phase 2 review ends):

| | `probe-1017-high` | `probe-1214-high` |
|---|---|---|
| Runs scored / planned | 4 / 4 | 0 / 4 |
| Agent replies cut off at 8,192 tokens | 3 of 40 (7.5%) | 0 of 10 |
| Spend, settled + held | $0.201787 + $0 | $0.014808 + $0.141694 |
| Projected batch, with $2.00 headroom | $4.42 of $6.50 | no usable figure |
| Replay | 4 reproduced | 8 unreproducible, being void or crashed |
| Ledger | 46 attempts match, 0 held | 14 attempts match, 3 held |
| Served build | `…-tp2-7ad36243` | `…-tp2-ceac49bc` |

1017 at high passes every probe rule. 1214 at high trips the "not scored" rule, and the cause is ours: the laptop went into
standby at 01:53:58, seconds after the arm began, and woke at 10:11:27. All four first attempts lost their connection
(`fetch failed`), and the command's time limit then killed the restarts about a second after they began. The provider
accepted `high` on 1214, and nothing else about that arm is known. The rule stands, so the full batches wait for the owner.

The 1017 build here is a third one, after `e6e40bbc` and `9daa638d`, so the served build can also change between arms.

**Repeat of the 1214 probe** (`probe-1214-high-2`, 2026-12-31, the same four cases, 8,192-token limit): 4 of 4 runs scored, 0
refused, $0.135560 settled and $0 held, projected $3.63 of $6.50, 4 logs reproduced, 36 attempts match the ledger, build
`…-tp2-ceac49bc`. **4 of 36 agent replies were cut off (11.1%), so it trips the 10% rule** and no full batch started. 1017 at
high had 3 of 40; at low effort in dev-1 it was 4 of 568 (0.7%). Samples this small cannot tell 7.5% from 11.1%, so the limit
weighs on both high arms.

**Amendment: a wider output limit** (owner, 2026-12-31, before any full batch and with no result read). Reasoning counts
towards the output limit, so high effort under 8,192 tokens tests the effort and the limit together. All three arms now run
with `--output-limit 32768` (`e1/loop.mjs` OUTPUT_LIMITS): 32,768 tokens a reply and 270 s a send, up from 180 s. Both are
loop settings, so the harness version moves to `892fda65be34`; prompt version 3, the toolset, every other cap, the batch
names, the batch caps and the decision rule above stay as they were. No limit at all was rejected: each send reserves its
worst case, and a full 1,048,576-token reply is $1.26 against a run's $0.50.

- **New probes:** `probe-1017-high-wide` and `probe-1214-high-wide`, the same four cases once each, at most $2.50 each.
- **The cut-off rule is now:** the arm waits for the owner if more than one agent reply is cut off or agent send times out. It
  replaces the 10% rule. The other three rules stand.
- **Other causes the wide limit adds, reported per arm:** a send's retries share its 270 s, so a long reply after a retry can
  time out; and each send holds about $0.039 for output, not $0.010, so failed attempts use up a run's $0.50 sooner and can
  force its proposal early (`forced_by: money` in the run log).
- **Spend:** the $14 still covers everything, the first three probes' $0.493849 included.
- **Fix 4's check:** `dev-3` now differs from dev-2 by the output limit too. At low effort the old limit reached under 1% of
  replies in dev-1, so its effect there should be small, but it is one more difference to name in the result.

**Wide probe record** (2026-12-31 IST, operational figures only, 32,768-token limit, the same four cases):

| | `probe-1017-high-wide` | `probe-1214-high-wide` |
|---|---|---|
| Runs scored / planned | 4 / 4 | 4 / 4 |
| Agent replies cut off or timed out | 0 of 39 | 0 of 37 |
| Longest agent reply | 17,015 tokens | 6,933 tokens |
| Slowest agent reply | 63 s | 45 s |
| Spend, settled + held | $0.222617 + $0 | $0.143363 + $0 |
| Projected batch, with $2.00 headroom | $4.67 of $6.50 | $3.72 of $6.50 |
| Replay | 4 reproduced | 4 reproduced |
| Ledger | 45 attempts match, 0 held | 37 attempts match, 0 held |
| Served build | `…-tp2-7ad36243` | `…-tp2-ceac49bc` |

Both arms pass every probe rule, and the five probes have spent $0.859829 of the $14. No 1214 reply here passed even 8,192
tokens, where 4 of 36 had been cut off at that limit, so reply length varies a lot between runs of the same four cases. One
probe run a case cannot say how often a full batch will meet the limit; each batch reports its own cut-offs.

**Result:** the three batches have not run.
