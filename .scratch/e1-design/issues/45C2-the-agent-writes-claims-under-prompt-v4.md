# 45C2: The agent writes claims under prompt v4

**Design:** `.scratch/e1-design/45c-45f-figure-claims-design.md`

**What to build:** `propose` takes `claims[]` and a summary with `{id}` placeholders under prompt v4 and a new toolset version. Prompt v3 and its toolset are frozen as data, as prompt v1 is, and a replay picks the toolset its batch was pinned to, so dev-1 to dev-3 still replay. The `proposal` event keeps the model's arguments and the claims as resolved.

**Blocked by:** 45C

**Status:** ready-for-agent

- [ ] A v3 batch replays unchanged; a v4 batch pins the new harness version.
- [ ] A claim the resolver rejects is recorded with its reason, never refused as a malformed proposal.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
