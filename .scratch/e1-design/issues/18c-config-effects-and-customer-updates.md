# 18c: Config effects and customer updates

**Slice of:** 18: The executor applies a proposal once

**What to build:** Simulator writes for `update_plugin`, `rollback_deploy` and `enable_webhook` that rebuild the case with its fix from the landing time (F7, `buildCase`'s `fix`), and a notice store that keeps one customer update per key and rejects a repeat. The executor applies them in the fixed order (plugin/deploy, webhook, per order, notices) and reconciles each by re-reading the plugin version, the latest deploy, the webhook flag or the notice key.

**Blocked by:** 18b: Mark-paid lands once, keyed in the order

**Status:** ready-for-agent

- [ ] Lost ack, notice: a notice that landed with its reply lost is found by its key and logged `reconciled`; the store holds one.
- [ ] Every development case's oracle proposal executes to the end in the fixed order.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
