# 02: Private adjudication history

**What to build:** Judgments are saved to their own local database, bound to the exact run. Provisional, final and corrected judgments are appended.

**Blocked by:** 01 (Structured owner judgments)

**Status:** done

- [x] A repeated save stores one revision. A conflicting or stale one is refused.
- [x] A final judgment is refused while anything is missing. Corrections keep what came before.
- [x] The independent reviews are identical before and after, including when a save is interrupted.
