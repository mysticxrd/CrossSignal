# 45F2: The judge reads compact evidence

**Design:** `.scratch/e1-design/45c-45f-figure-claims-design.md`

**What to build:** The judge's input is the compact evidence by default, with one prompt line saying how to read it; the input format is part of `judge_version` and of the cache key, and raw input stays one flag away. Controls, their summaries and labels are unchanged.

**Blocked by:** 45F1

**Status:** ready-for-agent

- [ ] A raw and a compact judgement of the same control never share a cache line.
- [ ] A hash test holds the controls and labels byte-identical.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
