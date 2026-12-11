# 47: The sealed test revealed and the verdict

**Design:** `.scratch/e1-design/23-judge-v2-design.md`

**What to build:** Codex's sealed test is checked against its committed hash, scored once on the frozen judge, and reported per judge against the bar. Ticket 23 is marked done only if a judge meets it.

**Blocked by:** 46, Codex's sealed test

**Status:** ready-for-agent

- [ ] The test's hash matches the committed one; the frozen judge version is an ancestor commit.
- [ ] Per-judge catch and false alarms with counts and intervals, untested levels, and every miss's critique with "label disputable" counts.
- [ ] Ticket 23 is set done only if both judges meet the bar.
