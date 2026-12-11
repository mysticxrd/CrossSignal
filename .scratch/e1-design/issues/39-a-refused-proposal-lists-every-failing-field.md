# 39: A refused proposal lists every failing field

**Design:** `.scratch/e1-design/39-41-summary-shortener-design.md`

**What to build:** propose checks every rule beyond the schema and, when any breaks, refuses once with a note that
names each failing field; a text over its limit says its length and the overshoot. `proposeProblems(args, now)` is
exported for ticket 40. Toolset and harness versions move.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] dev-03 r3's and dev-16 r3's first-try arguments each come back naming both broken fields (summary and
      recheck_at; summary and the asked-and-targeted order).
- [x] A summary of 1,137 characters is refused as 1,137, 137 over 1,000.
- [x] A proposal that breaks no rule is recorded as before.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
