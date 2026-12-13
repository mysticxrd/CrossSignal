# 03: Saved cases for fixed failures

**Design:** `.scratch/e1-mistake-types/spec.md`

**What to build:** each code fix in the list gets an offline case on a stub provider that later versions must pass:
an agent cut-off is nudged and flagged; a judge cut is "not judged" and flagged; an over-length summary is shortened
within its limit. Existing tests that already guard a fix (capture guard, shortener) are linked from the list, not
copied. A prompt fix has no offline case: its entry names the report check to read over the next dev batch.

**Blocked by:** 02

**Status:** done

- [x] tests/e1-mistake-cases.test.mjs passes offline, and the list's test fails when a code fix names no case.
- [x] Every place in docs/mistake-types.md names its case; a code fix must name a test that exists, so renaming or deleting it fails the list test.
