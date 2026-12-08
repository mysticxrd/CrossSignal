# 28f: The checklist baseline on the card

**Slice of:** 28: Live lab, renderer and approval card

**What to build:** After a fix proposal's `run_closed`, the session runs the checklist policy as a read-only code run at the same case-clock second, never priced or executed, and binds it with a new session event `baseline { dip, run_id, baseline: { run_id, status, head } }` (owner's `baseline-event`). The card shows the checklist's proposal and where it differs: cause, kind, orders and rupees.

**Blocked by:** 28b: The approval card, end state first

**Status:** ready-for-agent

- [ ] The baseline's head is bound in the session chain and its log holds no `decision`; differences are listed field by field.
- [ ] A baseline that fails renders "checklist couldn't run" and never blocks the card.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
