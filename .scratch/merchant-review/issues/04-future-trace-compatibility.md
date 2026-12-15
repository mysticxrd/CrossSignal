# EVAL-01: Future trace compatibility

**What to build:** Reconstruct new E1 requests in the existing merchant reader without changing saved runs or reviews.

**Blocked by:** 02a, 02b and 02d

**Status:** done

- [x] Bind new attempts to the plan and card. Keep the two historical plans and freeze the current v3 and v4 prompts, ordered schemas and shortening settings.
- [x] Verify SHA-256 and UTF-8 length before masking. Refuse changed evidence and leave unknown or insufficiently pinned versions unavailable.
- [x] Test fictional forced requests and independent shortening retries. Distinguish original arguments from the recorded proposal after figure rendering.
