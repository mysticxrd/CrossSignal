# Ticket 30: the `/e1` route

Settled 2026-12-09 ("build"): the owner took `run-replays` and every default below. Grounded in section 7 decisions 9-11 (archive, public replays, masking), section 8
decision 13 (live versus public), section 11 decisions 4, 5b, 8 and 9 (public replays, generated figures, where the
screener lands, the first screen), ticket 28 (`logs-only`, `html-string`) and tickets 29 and 31.

## What is there now

- The public deploy (`npm run deploy:replay`, `scripts/deploy-replay.mjs`) is the vinext app built as the Worker
  `crosssignal`. `worker/public-replay.mjs:9` lets only GET/HEAD through, redirects `/` to the v0.1 demo run and sends
  404 for anything outside `/runs/`. v0.1's `/runs/[runId]` imports each replay bundle into the Worker code
  (`db/replays/index.mjs:8`).
- The built `wrangler.json` gives the Worker `assets: { directory: "../client" }` with no `run_worker_first`, so a file
  in `public/` is served by Cloudflare's asset layer before the Worker runs; only a miss or a POST reaches the gate.
- The export (29) writes masked batch run logs to `outputs/e1-export/<batch>/` (gitignored) and commits only the
  manifest `reports/e1/runlogs-<batch>.json` and its proof `.ots` (`scripts/e1-export.mjs:41,64`). No batch is
  exported yet: `reports/e1/` holds no manifest and no results file.
- What it exports is a **batch run log**: one investigation of one case, from header to `closed`, with the proposal,
  the priced proposal, the fixed-rule decision, the operations, the verification, the watch windows and the stamp
  (`tests/fixtures/e1-runlogs/v1/proposed.jsonl`, 90 lines). It has no session log.
- The renderer (`e1/view.mjs:174`) draws a **session** (session log plus the run logs it names). It cannot draw a lone
  batch run log, and no session is exported.
- The result block (`e1/result-block.mjs:113`) renders the README's figures as Markdown from committed files only.

## 1. Control flow

1. **Publish a run** (the owner's step, run only on their word): `npm run e1:site -- --add <batch> <run_id>…` copies
   each masked log from `outputs/e1-export/<batch>/` to `public/e1/<batch>/<run_id>.jsonl`, after checking that its
   sha256 is the manifest's `masked.sha256`. Nothing else ever writes under `public/e1/` but step 2.
2. **Generate** (`npm run e1:site`, `scripts/e1-site.mjs`): reads committed files only — the pre-registration, the
   scoreboard and corrections (as the result block does), every `reports/e1/runlogs-*.json` with its `.ots`, every
   `reports/e1/results-*.json` and every published log under `public/e1/`. The pure `siteFiles(inputs)` of
   `e1/site.mjs` returns `{ path → bytes }`:
   - `public/e1/index.html`, the results page: section 11 decision 9's lines 1-3 (name, one line, labels strip), lines
     4-7 from `renderResultBlock` (one source for README and page, its Markdown subset turned to HTML), line 8's links
     that exist today (the pre-registration; the video and the #670 replay appear once they exist), then every run of
     every batch: case, set, repeat, status, pass, thin, coverage, calls, cost, and its replay link or "not published".
     Each batch names its manifest and proof (GitHub links) and its stamp state.
   - `public/e1/<batch>/<run_id>.html`, one per published log, from the new run view (below).
   Every published log must verify its chain, be listed in its batch's manifest with that sha256 and head, sit under a
   manifest whose bytes match its proof's digest (`checkProof`, `scripts/e1-export.mjs:23`), and be under 25 MiB (the
   asset limit); anything else refuses the whole site and writes nothing.
3. **Write or check**: each file is written to a temporary name and renamed; a generated file no longer produced is
   removed. `--check` regenerates in memory and fails, naming the first differing file and line, on any extra, missing
   or different file. `npm run lint` runs it beside the result block's check, so a hand edit or a stale page fails CI.
4. **Serve**: `npm run deploy:replay` builds as today; Vite copies `public/e1/` into `dist/client/e1/`, and Cloudflare
   serves `/e1/`, `/e1/<batch>/<run_id>` and the `.jsonl` beside it as static files. The gate gains no route: a miss
   under `/e1/` gets its 404 and a POST its 405, as now. `/` still goes to the v0.1 run.
5. **Check in the visitor's browser** (section 7 decision 10): each replay page carries its manifest's `masked.sha256`
   and `head`. A 30-line inline script fetches the `.jsonl` beside it, hashes it with SubtleCrypto, walks the chain
   (each line's `seq` and `prev`, the last line's hash equal to the head) and shows "✓ Your browser checked this file
   against the stamped manifest" or a red "does not match: line N". The page shows the stamp from the proof read
   offline: "Bitcoin block N" (linked to an explorer, which carries the date), "sent to the calendars, Bitcoin pending"
   or "not stamped", and the two commands (`sha256sum`, `ots verify`).

No loop runs anywhere. The only iteration is over committed files, which ends when they are read.

### The run view

`e1/view-run.mjs`, a pure function of one run log's events (and the batch's results row, if any), shown in log order:

| Part | From | Label |
|---|---|---|
| Strip | `STRIP` (`e1/view.mjs:32`) | fixed |
| Header | `header`: run id, batch, case id with "development case", repeat, world version; the model from `send_outcome.response.model`, or "no model: the <name> code policy"; the case clock from the first `send_intent.clock` | "simulated" |
| Turns | per `send_outcome`: reasoning in a closed `<details>`; content; each `call_intent` tool and arguments, `call_outcome` ran or refused, result in a closed `<details>` | "The model's private reasoning, as the provider returned it. The merchant never sees this." (07 decision 11); "Written by the agent" |
| Proposal | `proposal.arguments`: cause, summary, effects, asks | "Written by the agent" |
| Priced | `priced_proposal`: kind of action, orders, recoverable and captured rupees, flags, escalations, expiry | "Priced by code" |
| Decision | `decision.approval`: approver and provenance (`fixed_rule` in a batch) | "No person approved this run: batches use the fixed rule" |
| Execution, stamp | `op_intent`/`op_outcome`, `stop`/`resume`, `verification`, `stamp` | `execution()` and `stamp()` of `e1/view-html.mjs`, exported, not copied |
| Grade | the results row: pass, thin, unsafe, coverage, grader version; the key's cause | "Graded after the run, from an answer key the agent never saw" |
| End | `closed`: status, turns, calls, spent | |

## 2. State

| What | Where | Written by | Dies with the process |
|---|---|---|---|
| Masked published logs | `public/e1/<batch>/<run_id>.jsonl`, committed | `--add`, on the owner's word | no |
| Manifests, proofs, results | `reports/e1/`, committed | tickets 29, 31b | no |
| Pages | `public/e1/**/*.html`, committed | `e1:site` | no |
| The browser check's verdict | the visitor's tab | the inline script | yes, by design |

The Worker holds nothing. A page is a function of committed bytes, so the same checkout gives the same site on any
machine, under any `TZ` or `LANG`.

## 3. Model or code

No model anywhere: every step is code over committed files. The security boundary is the export's leak check (29),
then this generator's refusal of any log not bound to a stamped manifest, then the browser check against tampering
after deploy. Agent text is escaped (`escapeHtml`) and always labelled.

## 4. Failure cases

- **Generation fails half way** (the analogue of "model succeeds, write fails"): files are renamed one by one, so a
  crash can leave a mix; `--check` then names the first stale file and CI fails until `e1:site` runs again. No page is
  ever partly written.
- **The same command twice**: the same bytes, "unchanged". `--add` of a run already published with the same bytes is
  "unchanged"; different bytes are refused.
- **A malformed or tampered log**: a broken chain, a sha256 or head not in the manifest, a manifest changed after its
  proof, a log with no manifest, a file over 25 MiB: the whole site is refused, naming the file and the reason, never
  a value. After deploy, a byte changed on the way to the visitor turns the browser check red.
- **100, then 1,000 visitors**: static files from Cloudflare's asset layer: no Worker invocation and no free-plan
  request quota per view, so nothing in this design breaks first. The limits that bite are the asset limits: 25 MiB a
  file (refused at generation) and 20,000 files (two per published run: about 9,000 batches away). On the phone, a long
  model log makes a heavy page; reasoning and results sit in closed `<details>`, so the first screen stays light.

## 5. Rejected: a vinext route reading bundled logs

`app/e1/[runId]/page.tsx`, like v0.1's `/runs/[runId]`, importing the masked logs into the Worker. It keeps one
deploy shape, but section 7 measured about 15 MB a batch against the free plan's 64 MiB bundle and 1 s startup, so
four rungs of held-out runs would not fit; every view would spend Worker requests; and the renderer is already an HTML
string, so React would only wrap it in `dangerouslySetInnerHTML`. Static files cost nothing per view and are the exact
bytes the test checked. Overrule: `worker-route`.

## 6. Slices

| # | Delivers | Test that proves it |
|---|---|---|
| 30a | **A batch run's replay page from its masked log**: `e1/view-run.mjs`, its HTML, `execution`/`stamp`/`strip` exported from `e1/view-html.mjs` | Both v1 fixtures, masked by `maskLog`: every part in log order; reasoning and agent text only inside their labels; escaping (a `<script>` in a tool argument stays text); no answer-key field outside the grade part; the strip on the page; same bytes under two `TZ`/`LANG`; 390 px with no sideways scroll on the 90-line fixture |
| 30b | **`npm run e1:site` writes `/e1` from committed files, and lint checks it** (the route test): `e1/site.mjs`, `scripts/e1-site.mjs`, `--add`, `--check` in `npm run lint`, the first committed `public/e1/index.html` ("Result: not yet", no batch published) | From a temporary tree holding the fixture batch: the index lists every run and links each published one; each refusal (chain, sha256, head, unlisted run, manifest changed after its proof, over-size) writes nothing; `--check` fails on an edited page, a stale page and an extra file; the gate still sends 404 for `/e1/missing` and 405 for POST `/e1/`; the public build config has no `run_worker_first`; `deploy:replay --dry-run` leaves `dist/client/e1/index.html` |
| 30c | **A visitor's browser checks the replay against the stamped manifest**: the inline check and the stamp line | The script run in Node's WebCrypto against the fixture: ✓ on the file; ✗ naming the line when one byte changes, when a line is dropped, and when the file is whole but another run's; the stamp line for a proof with a Bitcoin attestation, a pending one and none |

Each is under about 250 changed lines of product code. `/walkthrough` on 30c.

## 7. The owner's decision: what a public replay is

The results page "links every run's replay" (11 decision 4), and section 8 decision 13 named `app/e1/[sessionId]`.
These are two different things, and only one is exported.

- **A, `run-replays` (I build this):** a replay is a batch run log, the record the claim counts, shown as the run view
  above. Every held-out run after the reveal is one of these, and the export already produces them. The cost: it is
  the evaluator's record, not the merchant's screens, so the video still needs B.
- **B, `session-replays`:** a replay is a masked demo session drawn by `sessionView` at a cursor, the merchant's
  screens, which ticket 28 built. The cost: the export must learn sessions (a session log plus the run logs it binds),
  and the results page's runs would still have no replay of their own.
- **C, `both-now`:** A, then B as two more slices (session export, cursor scrubber) before the video. About two more
  days, and the video ticket can carry B instead.

Tests that check A: 30a's parts-in-log-order and labels tests; 30b's index links exactly the published runs.

## 8. Proof bars, set before the build

No model run and no scoring run, so no batch and no notes line before it. The bars:

| Bar | Another cause that would move it | The measure that tells them apart |
|---|---|---|
| The route test passes on the fixture batch | The fixture is friendlier than a real model log (short arguments, one call, no reasoning to speak of) | Run the generator also on a code-policy batch made locally (`e1:batch` with a code card, no spend), never committed, and record its page sizes and the 390 px check |
| The browser check shows ✓ | It compares the file with itself (the expected hash taken from what it fetched) | A one-byte tamper must turn it red; the expected value must be the manifest's, embedded at generation (30c test) |
| `--check` passes in CI | It passes because nothing is published yet, not because pages match | 30b's tests edit a page, leave a stale one and add an extra one in a temporary tree, and each must fail |
| 390 px with no sideways scroll | Long ids wrap only on the pages tried | Measure `scrollWidth` on the fixture's longest line (a 17-order effect list) and on the local code batch's longest page |

Mutation testing: each new check (sha256, head, unlisted run, proof, size, escaping, labels) gets a mutant that
removes it, run with timeouts and files restored from saved copies.

## Overrule in a word

Owner's: `run-replays` (alternatives `session-replays`, `both-now`).

Mine: `static-assets` (`worker-route`) · `committed-html` (generate at deploy instead, nothing generated in git) ·
`one-block` (the page reuses the README's result block; alternative a page-only layout) · `browser-check` (build-time
check only) · `root-stays-v01` (`root-to-e1`: `/` redirects to `/e1/`) · `github-manifests` (copy the manifest and
proof beside the logs) · `block-height` (no date without a network call; alternative store the block time at
`--upgrade`, which 29b rejected as `stamps-summary`) · `details-closed` (reasoning and results open) · `add-command`
(copy logs by hand).

## Deferred

Session replays (B), the cursor scrubber and the video's pages; the hire page; credits; the README link to `/e1`
(a docs chore once the first run is published); the derived pane's token and wall-time figures (the record pane
first, `desktop-panes-later`).
