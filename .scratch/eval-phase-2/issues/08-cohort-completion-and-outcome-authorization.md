# 08: EVAL-03c — Cohort completion and outcome authorization

**What to build:** Open the existing outcome comparison under separate permission and deliver the Phase 2 report.

**Blocked by:** 07

**Status:** done

- [x] Require all 12 adjudications and separate owner authorization. Recheck frozen identities and permission at every disclosure. Separate merchant judgment, evidence, action grade, simulated approval, execution and 48-hour watch.
- [x] Report merchant agreement across 8 proposal pairs and finding overlap across 12 pairs. Include coverage, time, disagreements, unknowns, second-reading discoveries and verified additional AI contributions even if zero. Require evidence for shared misses.
- [x] Shortlist supported regression candidates by harm, recurrence, confidence and verification cost. Allow an empty list. Defer automated checks and fixes. Assisted analysis requires separate permission and a sanitized owner extract.
- [x] Exercise the fictional workflow including unauthorized URLs, stale approvals, missing results, unresolved judgments, correct denominators and unchanged histories.

**Proof is fictional only.** The ticks mean the workflow is built and tested on invented reviews. No real outcome was opened and no real report exists. The real one waits for the owner's 12 real adjudications, real AI reviews (reviewer isolation is still unverified) and two separate owner permissions: comparison, then outcomes.

Try it: `node tests/fixtures/e1-comparison-host.mjs --outcomes`, then open `/outcomes`. The invented runs hold no approval, execution or 48-hour watch, so those parts show their empty states.
