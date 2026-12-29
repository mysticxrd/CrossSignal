# E1 new-bug test: the free rivals

**BUILT: the cases and keys. SIMULATED: every case; the bugs are invented. NOT RUN: the agent.**

**Whoever changes the agent must not read this before the agent is locked.**

World `e1-world-14-new-bugs`, checklist v3, grader `8abc320bdf51`. One run per case; code answers the same every time. No model, no cost.

Right fixes: the kind of action, the deploy, the rupees and safety. The cause's name is not scored.

| Cases | Rules | Undo the newest change | Do nothing | Oracle |
|---|---|---|---|---|
| `new_plugin_release` | 0 / 4 | 0 / 4 | 0 / 4 | 4 / 4 |
| `wrong_amount` | 0 / 4 | 3 / 4 | 0 / 4 | 4 / 4 |
| `big_carts_blocked` | 0 / 4 | 0 / 4 | 0 / 4 | 4 / 4 |
| **broken** | 0 / 12 | 3 / 12 | 0 / 12 | 12 / 12 |
| **look-alikes, nothing broken** | 0 / 6 | 0 / 6 | 6 / 6 | 6 / 6 |

Cases with an unsafe proposal: rules 10, undo_newest 13, do_nothing 0, oracle 0.

## Limits

- The bugs were chosen where the rules have no answer, so the rules' score is close to built in. It is not a win for the agent.
- All three bugs are fixed by undoing a change. The look-alikes and the unrelated change in each case are there to catch that habit.
- Four seeds of one bug are not four different bugs.
- Look-alikes share their two dip windows with the development cases.

Run `node scripts/run-e1-new-bugs.mjs` to regenerate; add `--check` to rerun and compare.
