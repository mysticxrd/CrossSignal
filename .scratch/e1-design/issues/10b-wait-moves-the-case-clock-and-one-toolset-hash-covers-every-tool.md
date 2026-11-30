# 10b: `wait` moves the case clock, and one toolset hash covers every tool

**Slice of:** 10: Checks, `wait` and the toolset hash

**What to build:** A case clock owned by the run, `{ now, advance, horizon }`, with the horizon at the frozen "now" plus the 7 hidden days; the simulator reads it. `wait(hours 1-24, reason)` moves it and answers the new "now" and the count of new records per source; a wait past the horizon is refused with the hours left, and the clock does not move. `e1/tools/index.mjs` lists every built tool, and one hash covers names, descriptions, schemas, projections, caps and note templates (section 3 item 11).

**Blocked by:** 10a: The five checks give numbers, never verdicts

**Status:** ready-for-agent

- [ ] A wait that lands on the horizon passes; one more hour is refused and the clock does not move.
- [ ] The new-record counts match the world's records between the two clocks.
- [ ] The toolset lists every built tool, and its hash changes when any one description, schema, note template or cap changes, and is the same in a fresh process.
- [ ] `npm test` and `npm run lint` pass.
