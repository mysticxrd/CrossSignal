# 43: Controls v2 from dimensions, with train and dev splits

**Design:** `.scratch/e1-design/23-judge-v2-design.md`

**What to build:** the judge's development controls, generated from a committed dimension spec (cause × failure × style × length): 20 tuples by hand, the rest from the filtered cross-product, each turned into a proposal over real-format results (code-policy runs on the development cases, offline) and labelled blind by a second reader. Train (30) and dev (100, v1's 20 folded in, 15 at real length) are committed; the test set's brief for Codex is written from the same spec.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] The dimension spec names every value; each control records its tuple and a `present`/`absent` label per judge; figure plants record the planted and true figure.
- [ ] Train and dev are disjoint (by id and by summary text); v1's 20 are in dev with labels mapped per judge.
- [ ] Real-length controls carry a code-policy run's full results; no model is called and nothing is spent.
- [ ] The blind reader's disagreements are listed and each is fixed or dropped.
- [ ] Codex's test brief (sizes, fresh seeds, sealing by hash) is committed; no test control is written by Claude.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` pass.
