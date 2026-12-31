# CrossSignal folder map

Where things live, so a task starts from the right files. `AGENTS.md` says how
to work. The frozen factory's task router, which this file replaced, is kept at
tag `factory-freeze-2026-10-03`.

## Product

| Path | Holds |
|---|---|
| `app/` | UI, server actions and the public replay page (`app/runs/[runId]/`) |
| `case-lab/` | The SaaS Case lab's browser page, served by `npm run case:lab` |
| `db/` | Cases from investigation to outcome, the schema and database runtimes |
| `db/a01/` | The A01 investigator, its tools and store |
| `db/benchmark/` | Gemini request, transport, budget and schemas |
| `db/cases/` | The SaaS Case lab: simulated world, conversion measurement, Case store, approval, execution and outcome |
| `db/replays/` | Committed replays, their timestamp proofs and `stamps.json` |
| `order-recovery/` | v0.2: the simulated order worlds for Razorpay #670 and #664 (`worlds/`), the code-only rival scripts and the simulators; #664's code is in `refund-ordering/`. The DeepSeek runner's lifetime spend ceiling is `spend.json`; its ledger is `crosssignal-order-model-budget.sqlite` in the shared git folder (`git rev-parse --git-common-dir`), so every worktree counts against one total |
| `e1/` | E1, the revenue-dip agent (design and tickets in `.scratch/e1-design/`): price cards, the Nebius transport and request layout, the ledger correction log, the GA4 world and its trigger, the toolset (`tools/`) and the agent loop |
| `merchant-demo/` | The merchant-facing demo (design and tickets in `.scratch/merchant-demo/`, and in `.scratch/simpler-merchant-demo/` for its simpler screens): its data format and reader (`incident.mjs`), its page (`page.mjs`, served at `/runs/merchant` and, for the second incident, `/runs/merchant/second`) and its incidents (`incidents/`); `scripts/merchant-demo-recorded.mjs` writes the two recorded ones on the page from their committed logs (`recordings/`; `--second` for the second), and `scripts/merchant-demo-example.mjs` and `scripts/merchant-demo-no-change.mjs` write fictional ones that only tests use. `recording.mjs` holds the stores and the checks for both AI recordings; `scripts/merchant-demo-record.mjs` rehearses one for free, and makes the paid runs only with `--live`. `branches.mjs` carries out in the simulator an approval or a rejection of the first, and changing nothing in the second, for `merchant-demo-recorded.mjs`; `history.mjs` reads the week before each alert, and the last day's orders, from the same stores, for the dashboard (`.scratch/merchant-dashboard/`), which `dashboard.mjs` makes from both incidents at `/runs/merchant/dashboard`, beside the pages it will replace; `words.mjs` holds what both say of a fix and its result. `tests/merchant-demo-journey-browser.mjs` plays both pages by keyboard with an accessibility check of every screen, and `tests/merchant-demo-dashboard-browser.mjs` measures the dashboard's drawings and plays its journey by keyboard; CI runs neither |
| `worker/` | The Cloudflare Worker, including the read-only replay gate |
| `supabase/`, `drizzle/` | Database functions, migrations, queries and scenarios |
| `data/ga4-merch/` | The GA4 merch-store daily data |
| `build/`, `public/`, `.openai/` | The build plugin, static assets and the hosting config the plugin copies into `dist/` |

## Running and proving

| Path | Holds |
|---|---|
| `scripts/` | Entry points: A01, B01, order recovery, the held-out seal check, the Case lab, replays, deploy and SQL generators |
| `tests/` | `npm test` suites; `scripts/test-offline.mjs` lists the retired ones |
| `tests/evaluator/` | Graders, rubrics and the batch comparison; `order-recovery/` holds the v0.2 cost grader and its answer keys |
| `reports/` | Committed results: B01 (`b01-w1/`, `b01-twins/`), order recovery with the held-out commitment (`order-recovery/`), the E1 world report (`e1/world.md`), the golden-case replay, the scenario matrix, and `earlier-results.md`, the results from before E1 |

## Workflow

| Path | Holds |
|---|---|
| `.claude/skills/` | The project's own `/design`, `/pr`, `/walkthrough`, `/handoff`, `/grill`, `/drill`; from `mattpocock/skills`, `/grill-with-docs`, `/retro`, `to-tickets` and the three they load (`grilling`, `domain-modeling`, `writing-for-agents`) |
| `skills-lock.json` | The source and content hash of each `mattpocock/skills` skill |
| `.agents/skills/` | Codex's entry point to `/grill`; Codex reads the other skills from `.claude/skills/` |
| `.claude/hooks/` | The hook that keeps Claude's tools out of `docs/owner/` |
| `.claude/settings.json` | Runs that hook and sets Claude's output style |
| `.github/workflows/ci.yml` | Lint, typecheck, tests and the factory freeze check |
| `.scratch/<slug>/` | A task with more than one slice: its design (`spec.md`) and one ticket per slice (`issues/`) |
| `GLOSSARY.md`, `docs/adr/` | The project's words and its hard-to-reverse decisions; each appears with its first entry |
| `docs/owner/` | The owner's own notes |
| `docs/run-locally.md`, `docs/images/` | Commands and folders for running it, and the README's pictures |

## Local only (gitignored)

| Path | Holds |
|---|---|
| `work/tasks/<slug>/` | A long or hard task: `handoff.md` (newest first), `notes.md`, `walkthrough.md` |
| `work/drills/<slug>/` | `/drill` exercises |
| `outputs/` | Local runs: A01, the B01 batches the reports cite (`outputs/b01/<date>`), Case lab state and drafts |
| `exa-results/` | Web research saved by search tools |

Each worktree has its own `work/` and `outputs/`, and removing the worktree
deletes them. One checkout is kept as home and never removed: batches that
must outlast a task are copied there before its worktree goes. Sessions start
there and load its `AGENTS.md` and skills, so `/pr` brings it up to main after
each merge.

## History

| Path | Holds |
|---|---|
| `factory/` | The frozen spec → data → build → verify → ship pipeline and its evidence |
| `docs/` (all but `owner/`, `adr/`, `images/`, `run-locally.md`, `credits.md` and `mistake-types.md`) | Phase notes and decisions from before the freeze; the factory's checks read these files, so they stay where they are |
| `_archive/` | Superseded phases |
| `examples/` | Starter-template examples, not product code |

Load `_archive/`, `docs/` or the factory's stages only when the task asks for
a historical comparison. Current decisions are in the merged PRs and the
README.
