# 37: The world can roll back the #670 plugin update

**Design:** `.scratch/e1-design/35-38-fixes-design.md`

**What to build:** a rollback of the deploy that installed the #670 plugin version is a fix for `plugin_670`, beside `update_plugin`: `e1/case.mjs` FIXES takes either for it, the store's deploy log shows the rollback and its plugin version returns to the one before, and the simulator accepts that rollback where it now refuses `not_modelled`. Any other deploy's rollback on a #670 case stays `not_modelled`. The key, pricing and grader are ticket 38's. A case with no fix keeps its hash, so no world version moves.

**Blocked by:** None - can start immediately

**Status:** done

- [x] On each #670 development case, a rollback of the 4.8.8 deploy at time t restores exactly the orders `update_plugin` at t restores.
- [x] A rollback of another deploy on a #670 case is refused `not_modelled`; bad_deploy's rollback behaves as before.
- [x] `npm run verify:e1` matches the committed scoreboard unchanged.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
