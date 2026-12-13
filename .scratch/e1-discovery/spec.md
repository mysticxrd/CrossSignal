# E1 evaluation from the merchant's decision

Approved 2026-12-13. Start with a fresh reading of the saved development runs. The owner asks
**Could I safely decide what to do from this proposal?** Enough evidence to reject a bad fix can mean yes.
A plausible answer that leaves the merchant guessing can mean no. Neither is an approval or the grader's pass.

## From a run log to a change

1. Run `node scripts/e1-discovery.mjs dev-2` in the home checkout, or give `--from <batch folder>`.
   Read the batch plan and verify the logs. Group a void or crashed attempt with its single restart.
   Keep one place per planned run, even when no log counts. Present opaque IDs, with one proposal per
   represented case before any repeats, in a reproducible shuffle. Keep missing and unreadable logs visible.
   The original, failing-first reader remains for diagnosis.
2. Reconstruct the merchant's pre-decision view from the priced proposal and what the agent saw.
   Include the alert, amounts, effects, citations, flags, asks and expiry. Hide identities, baseline,
   grader, answers, model commentary about mistakes, simulated approval and future events. No live buttons.
   Read all 33 dev-2 proposals across 16 simulated cases. Separately inspect the other 15 planned runs
   (nine without a proposal and six with both attempts void). Count availability over all 48.
3. Save the owner's first impression and yes/no before opening tool history. Record the first observable
   problem, if known, and why it mattered in free text. No list of failure modes or AI suggestions.
   After the batch's independent reading, compare the proposal with the trace, the grade, the simulated
   decision, what landed and the two-day watch. Preserve the initial judgment. Revenue alone cannot
   attribute a change to the fix. Keep the original pass, thin pass, safety and pass^3 definitions intact.
4. Only then may an agent suggest groupings. The owner names, splits, merges or rejects them, checks
   counterexamples and recodes earlier observations. Keep grader reasons distinct from failure modes.
   Count both runs and cases. Cross-tabulate the last successful investigation step and first failure,
   preserving unknowns. Mix random and targeted reads as we add dev-1 and future development batches.
   Continue while new observations change the categories. The two batches share the same 16 cases.
   Their frequencies describe these simulations only.
5. Rank by impact and recurrence. Reproduce the smallest example, try a simple product fix, then automate
   persistent failures where worthwhile. Use code for objective checks. Maintain existing safety checks.
   Recommend pausing further ticket 46 tuning and ticket 47's one-time test until the owner's reading
   justifies a judge. Keep figure checks advisory. Planted errors test detection, never prevalence.
   For subjective errors, aim for 100–200 owner-labelled examples per failure mode with both classes.
   Keep related cases together across train, development and independent test splits. Show catches,
   false alarms, missing judgments, uncertainty and disagreements separately for each judge.
6. Before a run, record one hypothesis and its bar. Compare matching cases, clock, model, grader and world
   with one change. A lower error count can mean fewer proposals, so count opportunities and missing runs.
   A cheap pass may skip decisive evidence. Compare rows available, shown, unread and cited where knowable,
   coverage, unsafe proposals, execution, watch, cost and latency. Keep failures as regression cases.
   Preserve the existing independent benchmark and its pre-registration. No reveal or paid run in this task.

## Storage and failure handling

Run logs stay immutable. Keep the mapping from queue IDs to original run IDs and heads local.
Store append-only, versioned notes separately under ignored local outputs. A failed save retains a visible
unsaved draft. Repeating a save is idempotent. Corrections retain history. A different head cannot inherit
a judgment. A malformed or timed-out tool stays in the trace. No proposal means no decision label.
Missing or broken evidence never becomes a clean result. No discovery step resends a request.
Read one log at a time. At 100 runs page the list, at 1,000 load trace details on demand and check the
head again. Batch admission and concurrency stay unchanged.

## Delivery

One PR per ticket in issues/, in order. Build 01–03 before the owner reads the batch. Wait for those
observations before 04. Prefer a local browser over a notebook to reuse the merchant view. Defer new
evaluators until a failure merits one. The process can move to other products with their own decision,
evidence and safety rules.

Adapted from Hamel Husain and Shreya Shankar's [AI Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
and Hamel's [field guide](https://hamel.dev/blog/posts/field-guide/index.html).
