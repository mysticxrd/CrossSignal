# 15a: The loop ends in `proposed` or a fail status

**Slice of:** 15: The agent loop ends in every status

**What to build:** `e1/loop.mjs` runs one run against an open run log: each send goes through `sendE1` with the request layout the cache needs, and each call through the toolset, with an intent line on disk before every send and every call. Up to 5 read calls a turn, run in the order listed; `wait` and `propose` must each be alone in their turn, or they are refused. A valid `propose` ends the run as `proposed` and sends nothing back. At 30 calls the next send is forced: tools cut to `propose`, `tool_choice` naming it. Fails: two malformed proposals, a second reply with no tool call (the first gets one nudge), more than 300k bytes in one send, a throwing tool. Every result the model sees carries `as_of` and `calls_left`; reasoning stays in the run log (ticket 02, finding 4). Tests run against a stub provider only: no key, no spend.

**Blocked by:** None (01, 10 and 14 are done).

**Status:** done

- [x] Stub runs end in `proposed`, `malformed_proposal`, `no_action`, `context_overflow` and `harness_error`, and each closed log passes `cardinality`.
- [x] `wait` and `propose` are refused unless alone in their turn; the reads beside them run.
- [x] At 30 calls the next send offers only `propose`, and the proposal is marked forced.
- [x] Each send's request starts with the previous send's, byte for byte, except the first forced send: cutting the tools to `propose` changes the tools block, so that send misses the cache once.
- [x] `npm test` and `npm run lint` pass.
