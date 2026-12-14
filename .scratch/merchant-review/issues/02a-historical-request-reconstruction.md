# 02a: Historical request reconstruction

**What to build:** Rebuild each historical model request offline so the reviewer can distinguish recorded evidence from a verified reconstruction.

**Blocked by:** 01

**Status:** done

- [x] Verify the pinned plan and card, source identity, chain, harness, frozen prompt and ordered schemas. Preserve the trigger, settings, cumulative history and forced tool restrictions.
- [x] Match SHA-256 and UTF-8 length before masking. Distinguish exact and redacted displays, unavailable data and failed verification. Never fall back to current code or persist raw requests.
- [x] Test altered bytes, length, hash, pin, unknown versions and missing or damaged inputs. Check both development batches offline using aggregate counts.
