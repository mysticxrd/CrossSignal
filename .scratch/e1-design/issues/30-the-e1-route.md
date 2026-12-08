# 30: The `/e1` route

**What to build:** The public `/e1` page serves exported runs and results.

**Design:** `.scratch/e1-design/30-route-design.md`

**Slices** (one ticket and one PR each, each built on `origin/main`): 30a: A batch run's replay page from its masked log · 30b: `npm run e1:site` writes `/e1` from committed files, and lint checks it · 30c: A visitor's browser checks the replay against the stamped manifest.

**Blocked by:** 28: Live lab, renderer and approval card; 29: Export mask, manifest and timestamp

**Status:** ready-for-agent

- [ ] A route test.
- [ ] `npm test` and `npm run lint` pass.
