# 01: Check the real files without writing

**What to build:** One command opens the private review files read-only, checks that they describe the same 12 investigations and that the panel would accept every entry of the registration sheet, then prints counts and a fingerprint.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Every file is byte for byte the same after the check, whether it passes or fails.
- [x] Changing any one of the locked reviews, AI review, assignment, judgment file or sheet is refused, and the message names the failed check without quoting review text.
- [x] A missing judgment file is refused and not created.
- [x] Sheet rows are matched to questions by their wording, so swapped rows are read correctly and unknown wording is refused.
- [x] A changed sheet gives another fingerprint.
