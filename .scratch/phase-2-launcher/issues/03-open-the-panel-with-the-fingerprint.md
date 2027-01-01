# 03: Open the panel with the fingerprint

**What to build:** Passing the printed fingerprint back opens the panel on the 12 investigations at a fixed local address.

**Blocked by:** 02

**Status:** done

- [x] A wrong or outdated fingerprint, or no fingerprint, opens nothing.
- [x] A browser test on invented reviews covers reveal, save, stop, reopen and starting twice. Unsaved edits survive a restart.
- [x] A planted outcome appears in no page, log or error, and the test first proves it is there. The outcomes address is not found.
- [x] The originals are byte for byte the same after a reveal and a save, and a direct write to them is refused.
