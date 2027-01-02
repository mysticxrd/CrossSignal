# CrossSignal engineering goal

CrossSignal demonstrates my ability to build, evaluate and improve AI agents
for AI engineers and hiring teams. Make evaluation a particular strength.
Use simulated merchant payment incidents to show how the agent investigates
revenue drops and proposes actions that require human approval.

Prefer work that improves the agent, demonstrates engineering ability with
evidence, or gets useful technical feedback from engineers. See Choosing work
before recommending a substantial task. `CONTEXT.md` maps the folders.

## Factory frozen

The factory is frozen at tag `factory-freeze-2026-10-03` and does not govern
ship-lane work. Leave `factory/` unchanged (CI fails a PR that touches it),
don't create gate, seal, preservation, proposal or review files, and don't stop
for factory gates; `node factory/status.mjs` reports history only.

## Loop

I own the design and the merge; you build, prove and teach. A chore changes no
product behaviour (dependencies, docs, config, CI or tests only) and skips
Design and Teach.

1. Isolate: one worktree and branch (`claude/<slug>` or `codex/<slug>`) per
   task, from `origin/main`.
2. Design: run `/design`; wait for "build". A task with more than one slice
   then gets one titled ticket per slice (Agent skills, below).
3. Build: one slice, under about 300 changed lines plus its nearest test, as
   one focused commit; `npm test` and `npm run lint` pass.
4. Review: run `/pr`. It reviews the diff locally, opens the PR and watches
   it in T3 when `watch_pull_request` is available. This applies to Claude
   and Codex sessions alike. Watch events work Codex's one review and fix CI.
   Each wake ends its turn. There is no polling.
5. Teach: on a task's last slice, run `/walkthrough` over the whole task
   before I merge it; earlier slices merge without one. It publishes the
   lesson as one artifact page; its four principle questions wait until I
   say "questions".
6. Merge: I squash-merge; you never do. The merge wakes `/pr` (after a CLI
   merge, I type `/pr`), which removes the worktree and brings the home
   checkout up to main. The next slice starts from the updated `origin/main`,
   on my word.
7. Deploy: `npm run deploy:replay` publishes only replays, labelled with run
   id, date and model.

Settle design choices yourself and list the alternatives I can overrule in a
word; no `TODO(human)`. One agent per task; start a fresh one only for a review
or a wide search, and when a skill says to dispatch a sub-agent for a fact,
look the fact up yourself. `docs/owner/` is mine: read it, never write it.
Codex: `/name`, or a skill's "call the Skill tool with `name`", means
`.claude/skills/name/SKILL.md`.

## Done

A slice is done when:
- `npm test` and `npm run lint` pass, and CI, which also typechecks, is green;
- the PR states my decision and the proof: test results always, and for
  prompt, tool or schema changes the benchmark that change touches against
  its baseline: B01 for the v0.1 investigator, the order-recovery reports for
  v0.2 (UI screenshots, before and after, come in the walkthrough, since `gh`
  can't attach images);
- the local review and Codex's review have nothing open, or every remaining
  finding has an answer;
- for the last slice of a product task, I've had the walkthrough;
- I merged it.

## Tools

| Tool | When |
|---|---|
| `/design` | Before a product change: brainstorm, then the design and my decision; on "build" it writes the tickets |
| `/pr` | When the build passes; its PR watch re-runs it on review, CI and merge events. Without T3, again after Codex reviews and after I merge |
| `/walkthrough` | On a task's last slice, after review, before I merge it |
| `/handoff` | Context past about half, or a session ending mid-task |
| `/grill` | Weekly, on the week's biggest change; the gaps feed the post |
| `/grill-with-docs` | When one word means two things or a design trips on names: an interview that writes `GLOSSARY.md` and ADRs |
| `/retro` | Weekly: what the week's sessions say to change in this workflow |
| `/drill` | When I want to rebuild something by hand |
| Codex review | Reviews each PR once on GitHub, when it opens; I can ask again with `@codex review` |
| B01 | Prompt, tool or schema changes to the investigator; see Model calls |
| A01 | One live investigation; see Model calls |
| Order recovery | v0.2 changes; see Order recovery |
| Case lab | `npm run case:lab`: the SaaS Case lab in a browser |

A task that spans sessions keeps `handoff.md` and `notes.md` in
`work/tasks/<slug>/` (gitignored). Before the last merge, move what's worth
keeping into code comments or the PR. `work/` and `outputs/` belong to one
worktree and are deleted with it, so copy a batch a report cites to the home
checkout before the worktree goes (`CONTEXT.md`, Local only).

## Agent skills

Codex discovers wrappers in `.agents/skills/`; invoke them with `$pr`,
`$design`, `$walkthrough`, or another skill name. Codex models share the
same `$pr` wrapper and the same workflow in `.claude/skills/pr/SKILL.md`.
T3 tool availability in the session determines whether the workflow can
watch the PR automatically. Restart Codex if a new entry does not appear.

`/grill-with-docs`, `/retro` and `to-tickets`, with the references they load,
come from `mattpocock/skills`, pinned in `skills-lock.json`. They read the two
conventions below.

### Eval work

Eval work changes what decides a result: graders, judges, answer keys, test
cases, scoring, or how people review and label runs. It also covers working
out why the agent got a run wrong; a run that crashed, timed out or hit a
provider error is ordinary debugging. The test: with CrossSignal's agent
unchanged, could this alter a score, a label or what a reviewer sees? The
evidence explorer, the merchant demo and that agent's prompt or tools are not
eval work, and neither is running a benchmark to prove a change to them. If a
change to them also alters a score or the reviewer's screen, that part is eval
work.

Before designing, building or reviewing eval work, read
`.claude/skills/evals-start/SKILL.md` and follow the method it routes to. Say
which method you used and any unmet prerequisite. Reading a method grants no
permission; `boundaries.md` beside it says what my "build" unlocks.

### Issue tracker

Local markdown, committed: a task's design is `.scratch/<slug>/spec.md` and
each slice is one ticket, `.scratch/<slug>/issues/<NN>-<title>.md`. A ticket's
`Status:` is `ready-for-agent` until the PR that builds it sets `done`. Name a
slice by its ticket title in talk, commits and PRs. No triage labels are used.

### Domain docs

Single context: `GLOSSARY.md` at the root holds the project's words, and
`docs/adr/` holds decisions that are hard to reverse; each is created with its
first entry. Name a domain idea with the glossary's word.

## Model calls

- Paid API spend is allowed (owner, 2026-11-15). DeepSeek V4.1 Flash on
  Nebius Token Factory is CrossSignal's model. Each DeepSeek send first
  reserves its worst-case cost in a ledger shared by every worktree, and sends
  stop at the lifetime ceiling in `order-recovery/spend.json`
  (`spend_ceiling_reached`); only I raise it.
- Keys (`NEBIUS_API_KEY`, `GEMINI_API_KEY`) come from the environment or a
  gitignored `.env`. Never print, log or commit them. Failures print the
  provider's full error with only the key hidden.
- Retries cover 429/500/503/504/529 only, bounded and inside the request deadline.
- The v0.1 investigator (B01, A01, Case lab) still runs on Gemini
  (`gemini-3.5-flash-lite`) until a feature ports it to DeepSeek. Its runner
  starts requests at least 4.5 s apart within one process, so run one batch
  at a time, in one worktree at a time.
- `node scripts/run-a01-gemini.mjs` runs one investigation, saved under
  `outputs/a01-gemini/` (gitignored).
- `node scripts/run-b01.mjs [--new] [--profile minimal|low] [--sets ...]` runs the
  benchmark; `minimal` is the B01 baseline, `low` adds LOW thinking with larger caps.

## Order recovery

- `node scripts/run-order-recovery.mjs` (#670) and
  `node scripts/run-refund-ordering.mjs` (#664) score every code-only script
  and rewrite its report in `reports/order-recovery/`; add `--check` to
  compare without writing.
- `node scripts/run-order-model.mjs --live --run-id <id> [--world 670|664]`
  sends the public world to DeepSeek V4.1 Flash on Nebius (`NEBIUS_API_KEY`),
  saved under `outputs/order-recovery-model/` (gitignored). `--prepare`
  prints the request without sending it.
- Cost, lower is better: right 0, asking a person 1, wrong final state 3,
  wrong capture 10.
- Ten held-out #670 orders stay sealed outside the repository, with only their
  hashes committed, until they are revealed after the model's prompt is
  committed. Don't look for, open or summarise them, and don't write their
  text, labels or location into a file, a PR or agent memory.

## Choosing work

Before recommending substantial work, briefly answer all four questions.

1. Which AI engineering capability would this demonstrate?
2. What evidence could an engineer inspect?
3. What simpler approach could produce that evidence?
4. What priority would this displace?

Challenge weak proposals even when I suggest them. Explain the tradeoff and
recommend a smaller step or deferral. Reuse the answers for the same scope.

Check the [roadmap](https://app.notion.com/p/437cb716dfb48111a42ef7cf5fe95846)
for current priorities. Until superseded, finish Phase 2 while preparing the
demo and evaluation results for external engineering feedback. Then take one
reproducible failure through a regression check and a measured intervention,
with separate phase approvals. Defer full payment integration and automated
judges until a concrete need justifies them. Priorities grant no permissions.

Each week's post explains one thing I couldn't explain before.
Spend two hours on the simplest fix before writing any doc about a problem.
Use the weekly `/retro` to identify workflow changes. There is no weekly PR limit.
