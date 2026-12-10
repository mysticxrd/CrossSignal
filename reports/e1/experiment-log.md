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

**Result:** dev-2 not yet run (runs on the owner's word).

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

**Result:** dev-2 not yet run (runs on the owner's word).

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
