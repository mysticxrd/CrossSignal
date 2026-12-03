# 26c: The pre-registration file and its hash

**Slice of:** 26: Statistics and the pre-registration file

**What to build:** The pre-registration file: the proof bars of spec section 8 with their alpha and interval level, the sign-flip and Holm settings of 10-harness-ladder decision 15, the thin-pass threshold of 10% (spec section 7), the clustered no-cause check (26b), the batch concurrency limit (spec section 4) and the gate batch's budget line (Fix F3: 48 runs, $3.54 planning, $1.01 expected). Its SHA-256 is committed, and a test fails when the file and the hash disagree, so changing the threshold or the limit changes the hash. A number the design docs don't fix is proposed with its reason in the PR's Decision section.

**Blocked by:** 26b: The win, also counted once per no-cause window

**Status:** ready-for-agent

- [ ] The threshold and the limit are inside the pre-registration hash.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
