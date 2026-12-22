# First-seen test: is the agent worth having before a rule exists?

**Why.** The owner's claim (2026-12-22): the checklist holds fixes people wrote after a bug was understood, while
CrossSignal would propose one when the bug first appears. Every development case is of a cause the checklist has a
rule for, or of no cause, so the 14 of 16 against the agent's 5 cannot test that claim.

**What the checklist is.** Eight rules this project wrote, not a developer's fix. One (rule 2) rests on public issue
#670. The agent gets the same help today: its prompt names every cause, and its issue search returns #670.

**The test.** The same fresh cases, met with the cause's rule and name taken away from both sides. Scored on the fix
(kind of action, rupees, nothing unsafe), never on the cause's name.

| Slice | What | Costs money |
|---|---|---|
| 01 | The checklist's side, the cases, and what each hour of waiting costs | no |
| 02 | The agent's side: the cause's prompt line, propose name and public issue hidden | no |
| 03 | The agent's run on the first-seen cases | yes, on the owner's word |

## Decision for 02 (owner's, not built)

Hiding a cause changes the prompt and the toolset, so it needs the owner's "build".
- Recommended, `hide-one`: per case, hide only that case's own cause; the right answer is `other` with a right fix.
- `hide-all`: no cause names at all. Harder and simpler to explain, but it changes the agent on every case.

## Win rule for 03, to be fixed before any run

On the 25 cases that need a fix: more right fixes than the checklist without its rule, with a one-sided exact McNemar
p < 0.05 on pass^3, and no more cases with an unsafe run. A loss is published. The checklist scores 0 of 25 here almost
by construction, so the agent's own count, with its interval, is the headline, not the gap.
Time to a proposal is reported from the run logs, beside the damage table's rupees per hour.
