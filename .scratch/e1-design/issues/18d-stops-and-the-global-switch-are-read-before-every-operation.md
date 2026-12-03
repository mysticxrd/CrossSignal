# 18d: Stops and the global switch are read before every operation

**Slice of:** 18: The executor applies a proposal once

**What to build:** Section 5 decision 9: a per-proposal stop and a global switch, read before every operation; unreadable means stop. A stop writes `stop` and leaves the proposal partially applied; going on needs a fresh approval over the remaining targets, while a crash resumes under the same one. The switch also blocks new approvals. The fault table's unreadable-switch and stop-between-capture-and-mark-paid rows stay with ticket 25.

**Blocked by:** 18b: Mark-paid lands once, keyed in the order

**Status:** ready-for-agent

- [ ] A stop between operations writes `stop`, sends nothing more, and a resume under the old approval refuses.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
