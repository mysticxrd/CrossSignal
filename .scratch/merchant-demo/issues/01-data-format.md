# 01: Define the merchant demo data format

**What to build:** One data format for an incident, and one reader that every screen gets its data from. The reader refuses incomplete, inconsistent and incorrectly labelled incidents, and works out every label, total and verdict itself. One fictional incident (six orders paid but still pending) comes with it for the screens that follow.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] The fictional incident reads as ₹32,000 down, ₹12,000 recoverable and ₹20,000 unexplained, with findings that are Confirmed, Likely and Unknown.
- [x] A missing or unknown field, a figure that does not add up, a step or finding that points at no evidence, and a branch that contradicts the proposal are each refused with the reason.
- [x] An incident written by hand cannot carry a recording's details, and a recording without them is refused. The disclosure is written by code from the kind of data.
- [x] Applying the fix and revenue recovering are separate results, and the recovery verdict is the one the real session uses.
- [x] The fictional incident is made by the same evidence code a recording will use, and a test fails if the committed file drifts from it.
