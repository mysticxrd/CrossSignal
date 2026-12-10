# 38: The key and grader accept the rollback

**Design:** `.scratch/e1-design/35-38-fixes-design.md`

**What to build:** a new kind `roll_back_and_recover` (capture_payments + mark_orders_paid + rollback_deploy) in `e1/tools/pricing.mjs`; the #670 answer key accepts it beside `update_plugin_and_recover`, its rollback aimed at the deploy that installed the plugin version; the grader's `wrong_kind` and `write_outside_set` read the accepted set. An ADR records that a cause may have more than one right fix. Toolset, harness and grader versions move.

**Blocked by:** 37: The world can roll back the #670 plugin update

**Status:** ready-for-agent

- [ ] An offline regrade of dev-1: dev-05/06 lose `wrong_kind` and `write_outside_set` and keep `wrong_capture`; the other 42 verdicts are byte-identical.
- [ ] `npm run verify:e1` matches the scoreboard unchanged (oracle 16/16, checklist 14/16).
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
