# 26: Statistics and the pre-registration file

**What to build:** McNemar, Wilson, sign-flip and Holm, and the pre-registration file: the bars, the thin-pass threshold of 10%, the clustered no-cause check (Fix F2), the batch concurrency limit and the gate batch's budget line (Fix F3).

**Blocked by:** 12: Grader v1 with oracle, self-test and thin passes; 13: The checklist baseline and the floors

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`): 26a: The four tests with known answers · 26b: The win, also counted once per no-cause window · 26c: The pre-registration file and its hash.

- [x] Known answers for each test.
- [ ] The win also computed with no-cause cases once per window.
- [ ] The threshold and limit are inside the pre-registration hash.
- [ ] `npm test` and `npm run lint` pass.
