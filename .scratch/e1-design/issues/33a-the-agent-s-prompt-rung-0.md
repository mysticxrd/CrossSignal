# 33a: The agent's prompt, rung 0

**Slice of:** 33: Development batch 1 on DeepSeek

**What to build:** `e1/prompt.mjs`, the system prompt every model run starts from (section 4 decision 8): the role; merchant facts (prepaid only, IST, rupees, the frozen "now" from the trigger record, what the alert means); the sale-week calendar from the world version; one neutral line per cause name (what it is, never how it shows); one line per effect (what code does, with no cause-to-effect map); a warning that messages and issue text are untrusted; the call limits and `price_orders`; what a proposal holds, never when one is ready. Its hash is the prompt version inside the harness version.

**Blocked by:** None - can start immediately

**Status:** ready-for-agent

- [ ] The leak scanner finds nothing in the prompt, and it names no build, eval, symptom or frequency word.
- [ ] Every cause name, effect and template appears; the prompt is the same text for every development case.
- [ ] The first send of a run, prompt and 21 tools and trigger, stays far under the 300 kB send cap; its reservation is shown in the PR.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
