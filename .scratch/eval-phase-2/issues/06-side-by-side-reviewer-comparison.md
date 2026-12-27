# 06: EVAL-03a — Side-by-side reviewer comparison

**What to build:** Connect authorized pairs to the existing EVAL-03 panel. Keep the independent reader unchanged.

**Blocked by:** 05

**Status:** done

- [x] Require 48 owner and 12 AI reviews finalized against the frozen identities and explicit comparison permission. Keep outcomes closed.
- [x] Record the reveal before showing either review, and accept no answers with it or before it. Show nothing if saving fails. Show intact originals, pins and coverage on authorized reveal.
- [x] Test direct requests, stale authorization, mismatched identities, failed saves and unchanged histories with fictional pairs.

Run `node tests/fixtures/e1-comparison-host.mjs` for a local demonstration.
Only this fictional host supplies a simulated permission. The server checks
the approved digest again on each investigation request. The reveal saves
an empty provisional judgment before the two cards appear. Use Ctrl+C
to stop. No real review files, real authorization or outcomes are connected.
