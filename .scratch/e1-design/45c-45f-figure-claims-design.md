# 45C-45F: Figures from evidence references, and compact evidence for the judge

Owner, 2026-12-12: "build, compact-only probe against the three raw probes". Sequence: 45C evidence references, 45D
code calculates and writes figures, 45E independent test on unfamiliar wording and wrong evidence, 45F evidence
prepared for the judge, then 46 resumes, then 47. The figure check stays advisory throughout.

## Decisions (owner, in the /design conversation)

1. Code owns factual phrases (A). The proposal's official summary is the one code writes from resolved claims; the
   model's own arguments are kept beside it for evaluation and replay. No new pass, approval or execution gate.
2. 45F compacts all evidence deterministically (A): every result, cited or not, with source references, exceptions
   and partial-page flags kept. Selecting evidence by relevance and model retrieval are deferred.
3. 45E coverage target 90% (A): at least 90% of claims with enough evidence get a decision; caught ≥ 90%, false alarms
   ≤ 10%, moved values accepted ≤ 10%, verification from the wrong source 0 observed. Missing-evidence claims are a
   separate set where "unable to verify" is right.
4. 46's next paid probe is compact-only (A), on the same 8 cause controls with probe 3's prompt plus one line on the
   compact format, compared with the three raw probes on file (cut-offs 4, 3 and 2 of 8: 9 of 24). Above 1 of 8 cut
   off, or h14 or d003 cut off again, stops spending until we look. Each paid run still needs its own approval.

## Control flow

1. The agent proposes (prompt v4, a new toolset version beside v3): `claims[]` of id, metric, source (the tool and
   the window it was called with), row filters, period, baseline, operation and precision; the summary holds
   `{c1}` placeholders. No claim carries a value.
2. 45C resolves each claim against the results shown in the same run only: the source must be a check result this
   run read, the filters must name keys and values its rows hold, money is summed in integer paise from `inr`, a
   baseline must be the same report's `week_before` and not null, and store_revenue's placed and paid rows are never
   summed together. Failure gives a reason, never a value.
3. 45D renders each resolved claim as a whole phrase (metric, direction, amount or percent, comparison period) and an
   unresolved one as a plain statement of uncertainty, with its reason kept. After the shortener, the 45B check reads
   the summary, cause note and side findings again; a figure no claim backs is flagged.
4. The `proposal` event keeps the model's arguments, the resolved claims, the rendered summary and the render version.
   Pricing and approval bind to the rendered proposal.
5. 45F compacts every result for the judge (below); a proposal without claims (v3: every current control and the
   sealed test) is compacted the same way, its claims listed as "none (format v3)".
6. The judge reads compact input; the input format is part of `judge_version` and of the cache key; raw stays a flag.

## Compact evidence (45F)

- A check result (rows) is kept whole; it is already small.
- A list result groups records by their exact non-identifier fields (status, event, code, attempts, method), each
  group with its count, every record id, money summed in paise, and min-max of times. A field that varies inside a
  group is shown as its range with the records at each end.
- A page with a cursor, or a `has_more`, says "partial: N shown, more exist"; a refused or failed call is kept as its
  error. Nothing the run read is dropped, cited or not.

## Fair comparison

- v3 prompt, toolset and replays stay as they are (frozen as data, as prompt v1 is), so dev-1 to dev-3 still replay.
- Summary formats (v3 against v4) are compared on agent runs; the judge's input format (raw against compact) on the
  fixed judge controls, whose summaries and labels never change (a hash test holds them).

## Proof bars (set before any run)

1. 45F loses nothing: every result index and source id in raw is in compact; a fixed set of code queries (counts by
   status and event, paise sums, min-max, attempts) answers the same on both for all 130 dev controls; the 45B
   checker gives the same outcome on both; every hand-labelled contradiction witness of the dev controls labelled
   `contradicted_cause: present` survives. Other cause: the queries miss the kind of fact a contradiction rests on;
   the witness list measures that.
2. d052's compact input shows 8 visible order.paid deliveries, attempts 6 on all 8 (disproves "none were retried");
   d003's says the page is partial, 8 of 23, so six attempts is not shown for all 23.
3. Size: median and largest reduction reported, no bar.
4. 45E as decision 3, by metric and by wording, unfamiliar paraphrases reported on their own.

## Rejected alternative

Judge retrieval on demand: smaller inputs, but more paid calls, and a judge that never asks for the counterexample
misses the contradiction without a trace. Compaction puts everything in front of it every time.

## Slices

| Ticket | Delivers | Blocked by |
|---|---|---|
| 45C | Code resolves an evidence reference to its value (pure, no schema change) | None |
| 45C2 | The agent writes claims under prompt v4, beside a frozen v3 | 45C |
| 45D | Code calculates and writes the figure | 45C2 |
| 45E | Proved on unfamiliar wording and wrong evidence | 45D |
| 45F1 | Compact evidence with an offline loss report | None (reads results only) |
| 45F2 | The judge reads compact evidence | 45F1 |
| 46 | Resumes from 3b4587c, compact-only probe | 45F2 |
| 47 | Unchanged | 46 |
