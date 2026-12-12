# 01: Blind investigation review queue

**What to build:** List the planned development investigations in a repeatable blind order. Keep proposals apart from runs that never reached a merchant decision.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] An offline fixture proves one item per planned run, verified restart links, and visible missing, unreadable and conflicting logs.
- [x] Changing a verdict or later outcome cannot reorder the proposals or expose it in the queue. Repeats are spread across cases.
- [x] The read-only CLI reconciles dev-2 to 48 planned runs, 33 proposals across 16 cases, nine without a proposal and six exhausted restarts.
