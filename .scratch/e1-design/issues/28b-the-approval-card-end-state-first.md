# 28b: The approval card, end state first

**Slice of:** 28: Live lab, renderer and approval card

**What to build:** The card opened from a proposal notice, in section 5 decision 11's order: the end state; the cause and the agent's summary, labelled "Written by the agent"; the cited records, each tagged "not read" when no tool result in the run showed it; the flags (rupees vs gap, deadline under 6 h, born expired, escalation, repeat); asks; the case time left; approve or reject, with one confirmation per escalation. Every figure from the priced proposal.

**Blocked by:** 28a: The renderer shows a session up to a cursor

**Status:** ready-for-agent

- [ ] The card's figures equal the notice's priced proposal; a cited record no result showed is tagged "not read".
- [ ] No key or value in the view carries the grader's or the answer key's fields.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
