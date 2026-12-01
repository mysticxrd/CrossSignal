# 06e: A fix stops its cause from the hour it lands

**Slice of:** 06: Other causes and the 16 development answer keys

**What to build:** Fix F7: a world built with a fix time for a fixable cause (#670 by `update_plugin`, webhook disabled by `enable_webhook`, the bad deploy by `rollback_deploy`) leaves every payment from that hour as the baseline has it. Late authorization, the outage, the traffic drop and the delayed webhook run their course whatever is fixed. The executor (ticket 18) calls it. No world bump: with no fix, every world is unchanged.

**Blocked by:** 06a: Answer keys for the 12 cases the world builds, and the no-cause window split

**Status:** ready-for-agent

- [ ] For each fixable cause, payments after the fix hour equal the baseline's, and those before it equal the unfixed case's.
- [ ] A fix on a cause it does not stop is refused.
- [ ] With no fix, every development key and world hash is unchanged.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
