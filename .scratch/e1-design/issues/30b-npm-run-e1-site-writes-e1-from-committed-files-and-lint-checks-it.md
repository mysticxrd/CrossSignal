# 30b: `npm run e1:site` writes `/e1` from committed files, and lint checks it

**Slice of:** 30: The `/e1` route

**What to build:** `e1/site.mjs` (`siteFiles(inputs)`, pure) and `scripts/e1-site.mjs`: the results page `public/e1/index.html` (first-screen lines 1-3, the README's result block as HTML, the links that exist, every run of every batch with its replay link or "not published", each batch's manifest, proof and stamp state) and one replay page per published log under `public/e1/<batch>/`. `--add <batch> <run_id>…` copies masked logs from `outputs/e1-export/` after checking the manifest; `--check` runs in `npm run lint`. The first committed index says "Result: not yet" with no batch published.

**Blocked by:** 30a: A batch run's replay page from its masked log

**Status:** ready-for-agent

- [ ] The route test: from a temporary tree holding the fixture batch, the index lists every run and links each published one.
- [ ] Each refusal (broken chain, sha256 or head not in the manifest, unlisted run, manifest changed after its proof, over 25 MiB) writes nothing; `--check` fails on an edited, a stale and an extra page.
- [ ] The gate still answers 404 for `/e1/missing` and 405 for POST `/e1/`; the public build config has no `run_worker_first`; `deploy:replay --dry-run` leaves `dist/client/e1/index.html`.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
