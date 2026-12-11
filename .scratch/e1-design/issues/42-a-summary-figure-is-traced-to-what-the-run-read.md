# 42: A summary figure is traced to what the run read

**Design:** `.scratch/e1-design/23-judge-v2-design.md`

**What to build:** the `unsupported_figure` code check. Every number in a proposal's summary, cause note and side findings is traced to a value shown in a result the run read, a priced figure, or arithmetic on one result's values (rule B in the design: sums, quotients and averages, percent changes, marked rounding, other date formats, counts in words). It reads the judge's input alone, sits beside pass, observe-only, and moves no grader version. A CLI prints its flags over a batch's run logs or the controls.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] A test per figure form: shown value, priced figure (paise and rupees), subset sum in one result, quotient or average, percent change, marked rounding (`~`, k, L, lakh, crore, precision written), date and time formats, counts in words, record ids.
- [x] v1's c02 coherent `₹4,085.40` is supported; c01's and c07's planted figures are flagged.
- [x] Offline over dev-1 and dev-2 (72 proposal logs: 65 runs and 7 restarted attempts): every flag is listed in the PR, by run and figure; 24 flags in 15 proposals.
- [x] Coincidence, printed per class: exact amounts 43/4,858 (0.9%) meet the 10% bar. Counts (62.7%) and percents (88.9%) miss it: a real result shows ~500 measured numbers, so code cannot police them. Enforcing on amounts, ids, dates, times and versions only is the owner's call.
- [x] The module imports nothing that reads the answer key; grader, toolset and harness versions are unchanged.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
