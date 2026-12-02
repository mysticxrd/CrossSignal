# 12: Grader v1 with oracle, self-test and thin passes

**What to build:** Pass = f(run log, answer key, world version, grader version). Oracle proposals pass, planted bad proposals fail, and every pass carries a thin flag: true when no result the run saw held the decisive evidence (owner's decision C).

**Blocked by:** 06: Other causes and the 16 development answer keys; 11: `propose`: schema, kind of action, rupees

**Slices:** 12 (PR 70, the grader), 12b (the grader grades the loop's own logs, and PR 70's Codex findings)

**Status:** done

- [x] The oracle passes all 16 development cases.
- [x] Every planted bad proposal is caught, including the 9.9%/10.1% edge.
- [x] A right-cause run that never read the decisive record gives pass = true, thin = true.
- [x] A citation never read is `unread_record`.
- [x] `npm test` and `npm run lint` pass.
