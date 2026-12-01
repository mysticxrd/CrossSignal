# 06d: A bad deploy breaks one segment

**Slice of:** 06: Other causes and the 16 development answer keys

**What to build:** A deploy in the deploy log breaks checkout for one segment (a device or a method) from the hour it lands: those customers' payments are never created. Its answer-key rule (effect `rollback_deploy`; decisive evidence: the deploy and the GA4 days) and one development case (dev-16) join. World bump.

**Blocked by:** 06a: Answer keys for the 12 cases the world builds, and the no-cause window split

**Status:** ready-for-agent

- [ ] A bad-deploy case crosses the trigger and passes the counterfactual check; its deploy is served by `listDeploys` at "now".
- [ ] All 16 development keys recompute byte for byte, and every cause has a case that crosses the trigger.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
