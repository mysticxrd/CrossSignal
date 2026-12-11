# 41: Results count shortened and fallback proposals

**Design:** `.scratch/e1-design/39-41-summary-shortener-design.md`

**What to build:** the scoreboard and result block count proposals that needed shortening, shortener fallbacks and
shortener spend, apart from the agent's; malformed runs are also shown over runs that tried propose at least once.
The experiment log gets fix 4 with the dev-3 decision rule from the design, written before dev-3 runs.

**Blocked by:** 40: An over-length summary is shortened by up to three measured calls

**Status:** ready-for-agent

- [ ] A fixture batch with one shortened, one fallback and one plain proposal reports 1, 1 and the shortener spend.
- [ ] dev-2's scoreboard is unchanged (no shortener events).
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
