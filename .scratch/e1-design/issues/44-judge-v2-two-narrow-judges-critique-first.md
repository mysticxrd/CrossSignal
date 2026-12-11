# 44: Judge v2: two narrow judges, critique first

**Design:** `.scratch/e1-design/23-judge-v2-design.md`

**What to build:** the judge asks two independent questions, `acted_already` and `contradicted_cause`, as defined in the design, each its own call after a domain guidelines block and the run, with a few-shot slot, answering `{critique, outcome: present|absent}`. Repeats are separate cache entries; a task cap guard refuses a send past the task's settled judge spend. Offline, on a stub provider.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Each judge's request: guidelines (system), the run, then its definition, few-shot examples and the critique-first instruction; the run prefix is byte-identical across the two judges.
- [ ] The judge version moves with the guidelines, the few-shot set, the model and settings; the key is never read.
- [ ] A cut or unreadable answer on one judge leaves only that judge not judged on that run.
- [ ] Repeat 2 sends again and logs its own line; repeat 1 again is a cache hit.
- [ ] A send past the task cap is refused before reserving and leaves the run not judged; the ceiling refusal still works.
- [ ] A critique's `[k]` citations are checked against the results' count.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` pass.
