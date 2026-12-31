# 03: Open the panel with the fingerprint

**What to build:** Passing the printed fingerprint back opens the panel on the 12 investigations at a fixed local address.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] A wrong or outdated fingerprint, or no fingerprint, opens nothing.
- [ ] A browser test on invented reviews covers reveal, save, stop, reopen and starting twice. Unsaved edits survive a restart.
- [ ] A planted outcome appears in no page, log or error, and the test first proves it is there. The outcomes address is not found.
- [ ] The originals are byte for byte the same after a reveal and a save, and a direct write to them is refused.
