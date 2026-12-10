# CrossSignal

An AI incident investigator. It reads a store's signals (daily revenue, deploys, service health and support
messages), names the change behind a revenue drop and recommends an action that a person must approve. It never
takes the action itself.

**Live demo:** [crosssignal.hishamxrd.workers.dev](https://crosssignal.hishamxrd.workers.dev), a read-only replay
on Cloudflare's free Workers plan (`npm run deploy:replay`). You can also [run it locally](#run-it-locally).

## E1: the revenue-dip agent (in progress)

The current work: an AI agent that finds why a merchant's revenue dipped and proposes a fix a person approves,
tested against a code-only checklist on simulated cases. The block below is written by code from committed files.

<!-- e1-result:start -->
<!-- Written by `node scripts/e1-result-block.mjs` from committed files; `npm run lint` fails when this differs. -->
**Result: not yet.** No held-out run has been made.

The win test, written before we looked: one-sided exact McNemar against the checklist, on per-case pass^3 (α = 0.05, Wilson score, two-sided 95%); the Wilson lower bound strictly above every constant floor's pass rate: always no cause, always #670, always wait; no more units with an unsafe run than the checklist; and the win is computed again with each crossing window's no-cause cases as one unit, and must hold both ways. Pre-registration: [`e1/preregistration.json`](e1/preregistration.json), sha256 `188fe7b76fc5d6775c9d8ebc3630f0628dbabf155fe21ee21c7c4e6abbe82b01`.

No generated development batch results are committed for this block. The design: [`.scratch/e1-design/spec.md`](.scratch/e1-design/spec.md).

**Development: 16 simulated cases** (world `e1-world-14`; development figures are never the claim):

- Code only, no model: checklist v3 14/16 · oracle 16/16 · floors: always no cause 4/16, always #670 0/16, always wait 2/16.

BUILT: the agent loop, tools, grader, checklist and export · SIMULATED: every case, in a merchant world anchored to Razorpay WooCommerce issues #670 and #664 · PLANNED: adding agent results to this block, the held-out reveal.
<!-- e1-result:end -->

### What development batch 1 found

[Development batch 1](https://github.com/mysticxrd/CrossSignal/pull/127) used real DeepSeek V4.1 Flash calls on
simulated merchant cases. It passed **19 of 48 runs**, with all three repeats passing on **2 of 16 cases**.
The deterministic checklist passed **14 of 16** of the same development cases.

In the six runs for the two #670 cases, the model found the right plugin issue but proposed capturing extra
payments for orders that were already marked Processing. The [capture guard](https://github.com/mysticxrd/CrossSignal/pull/128)
now checks that the proposed mark-paid operation would actually move the order to Processing. Merely listing an
already-processing order under mark-paid is not enough. Regression tests reject all six recorded proposals before
any simulated write, even without the earlier rollback refusal.

This is development evidence: no held-out result and no live payments or measured merchant recovery.

Every public source E1 uses, from the GA4 data and Razorpay issues #670 and #664 to the docs its tools follow, is credited in [docs/credits.md](docs/credits.md).

## What the demo shows

One recorded investigation, replayed read-only: every tool call the model made, what came back, its finding and
recommendation, and the grade a separate grader gave it against a frozen answer key. Nothing on the page calls a
model or changes anything, and the Approve button is disabled. Each replay is labelled with its run id, date and model.

The demo run is case B17, where a checkout deploy broke validation for mobile shoppers. The tool-using model queried
revenue twice and engineering once, blamed the deploy and recommended a rollback for a person to approve: 5/5. The
page links the other two recorded runs of the same case, including the one that scored 0/5.

## Results so far (W1)

`gemini-3.5-flash-lite` on the Gemini free tier with LOW thinking (profile `low`), commit `a37afcc`, run on
2026-10-06. Five cases built on a real store's daily traffic and sales; each incident was injected into those rows and
labelled before any run, and the deploys, health readings and support messages are synthetic. Three batches, each one
fresh run of every case with every method. A run scores one point per check passed: status, cause, change, segment
and rollback.

| Case | What happened | Single-shot model | Tool-using model | Rules |
|---|---|---|---|---|
| B16 | Traffic mix shifted away from desktop | 4/15 | 7/15 | 2/5 |
| B17 | A checkout deploy broke validation on mobile | 13/15 | 10/15 | 5/5 |
| B18 | The payment provider had an incident | 11/15 | 9/15 | 1/5 |
| B19 | No incident, only the ordinary weekly dip | 11/15 | 11/15 | 3/5 |
| B20 | Data arrived late; the right answer is "not enough evidence" | 0/15 | 2/15 | 5/5 |
| **All** | | **39/75 (52%)** | **39/75 (52%)** | **16/25 (64%)** |

Rules is the no-model baseline in `db/benchmark/daily-rules.mjs`. It scores the same in every batch, so it is shown
per batch; its rules were written for these incident families, so read it as a reference point, not a rival.

| Mean per run | Single-shot | Tool-using |
|---|---|---|
| Tokens (input + output) | 5,439 | 25,904 |
| Gemini requests | 3.1 | 17.6 |
| Wall time (free-tier spacing included) | 16.3 s | 84.5 s |

What it says so far:

- Letting the model call tools did not beat one well-packed prompt: both scored 39/75, and tool use cost about
  five times the tokens and time.
- Both models fail B20. Asked about a drop the data cannot explain, they name a cause anyway.
- The sample is small. Batch-to-batch swings (the tool-using model scored 5, 0 and 5 on B17) are as large as the
  gap between methods.

The full comparison, with per-check results, how runs ended and how each check is graded, is in
[reports/b01-w1/COMPARISON.md](reports/b01-w1/COMPARISON.md), written by `tests/evaluator/compare-b01.mjs`.

## Since W1

Two questions came out of W1, and each has a committed report. Everything in this section is simulated.

### Did the model read the evidence, or guess? (twin cases)

B21 to B24 are two pairs of cases that show the same evidence and hide opposite truths, so an answer that never
reads the deciding rows cannot be right on both. The same grader also scores answers that read nothing at all.

| Who | Checks passed |
|---|---|
| Always abstain, keeping an outage open | 13/20 a batch, 39/60 over three |
| Rules, the no-model baseline | 14/20 a batch, 42/60 over three |
| Single-shot model | 33/60 |
| Tool-using model | 34/60 |

`gemini-3.5-flash-lite`, profile `minimal`, commit `97e1bff`, three batches. Neither model beat an answer that
ignores the data, so a score on these cases is not yet evidence of reading.
[reports/b01-twins/COMPARISON.md](reports/b01-twins/COMPARISON.md) has the per-case answers.

### Can a model beat a script? (order recovery)

A second world is anchored to two public bug reports against Razorpay's WooCommerce plugin, issues
[#670](https://github.com/razorpay/razorpay-woocommerce/issues/670) and
[#664](https://github.com/razorpay/razorpay-woocommerce/issues/664). The reports are real; every order, message
and merchant answer is invented, and the plugin was never run. Each method decides what to do with a queue of
stuck orders. Cost, lower is better: right 0, asking a person 1, wrong final state 3, wrong capture 10.

| Method (no model in any of them) | #670, six orders | #664, four orders |
|---|---|---|
| Do nothing | 15 | 9 |
| Always ask a person | 6 | 4 |
| Fields script | 23 | 1 |
| Fields script, asking wherever there is a message | 3 | same as fields |
| Words script: three keyword rules | 1 | same as fields |

Built: the simulator, the scripts and the grader. Planned: the model, approval and a page. The keyword rules were
written after reading the three messages they score on, and they reach the lowest cost the grader allows. So these
orders cannot show a model beating a script. A model can only tie.

The fair test is ten further #670 orders that no script and no model has been scored on. Their files are kept
out of this repository and only their SHA-256 hashes are published, in
[reports/order-recovery/heldout-670.commitment.json](reports/order-recovery/heldout-670.commitment.json). The
model's prompt gets committed before the orders do, so git history shows which came first. The win rule was
written down in advance: the model must cost less than the best script in each of three runs, make no wrong
capture and cite the records that decide each order. A tie goes to the script and a loss is published.

Limits: a model wrote the ten orders and another model reviewed them; no person labelled them. The hashes show
the files did not change after sealing. They do not show that nobody read them.
[reports/order-recovery/heldout-670.md](reports/order-recovery/heldout-670.md) has the full account, beside the
reports for [#670](reports/order-recovery/razorpay-670.md) and [#664](reports/order-recovery/razorpay-664.md).

## How a replay is checked

There are two checks, one inside the recording and one outside it.

1. **Chain intact.** Each row's hash covers the row before it, as the recorder wrote them. This catches a careless
   edit but not a careful one: whoever edits a row can recompute every hash after it.
2. **Timestamped.** Each recording's sha256 is timestamped with [OpenTimestamps](https://opentimestamps.org), which
   commits it to a Bitcoin block (`db/replays/<runId>.json.ots`). The page hashes its own copy, and if the bytes no
   longer match the stamp it hides the finding and the grade. A rewritten recording would need a new stamp, and that
   stamp would carry a later date.

To check one yourself, download a recording from `db/replays/` with its `.ots` file and drop both on
opentimestamps.org. The timestamp proves the file has not changed since it was stamped. It cannot prove what
happened before then (the W1 runs were recorded on 2026-10-06 and stamped on 2026-10-13), or that the replies came
from Gemini, because Google does not sign them.

## Run it locally

Requires Node.js 22.15 or later.

```bash
npm install
npm run dev
```

Then open `http://localhost:3000/runs/r_c72728d0a839`. Other commands:

| Command | What it does |
|---|---|
| `npm test`, `npm run lint` | Offline test suites and lint |
| `node scripts/run-b01.mjs --profile low` | Runs the benchmark. Needs `GEMINI_API_KEY`; requests start at least 4.5 s apart |
| `node scripts/run-order-model.mjs --live --run-id <id>` | Sends public #670 to DeepSeek V4.1 Flash on Nebius. Needs `NEBIUS_API_KEY`; stops at the lifetime spend ceiling in `order-recovery/spend.json` |
| `node scripts/export-replay.mjs --batch <batch> --case B17 --method tool-using-model` | Copies a graded run into `db/replays/` |
| `node scripts/stamp-replays.mjs [--upgrade]` | Timestamps new recordings; `--upgrade` adds the Bitcoin block once the calendars have committed |
| `npm run deploy:replay` | Publishes the read-only replay to Cloudflare's free Workers plan |

## Layout

| Path | What it holds |
|---|---|
| `app/runs/[runId]/` | The public replay page |
| `db/replays/` | Committed recordings, their timestamp proofs and `stamps.json` |
| `db/benchmark/` | Gemini request, transport, budget and schemas |
| `tests/evaluator/` | Grader, rubrics and the batch comparison |
| `order-recovery/` | The simulated order world and its code-only scripts; grader in `tests/evaluator/order-recovery/` |
| `worker/` | The Cloudflare Worker, including the read-only gate |
| `reports/` | Committed results |

## History

Until October 2026 this repository was built through a staged spec → data → build → verify → ship "factory", which
shipped an onboarding-rescue approval demo and a local replay of the A01 investigation mechanics. The factory is
frozen at tag `factory-freeze-2026-10-03`. Its evidence stays in `factory/` and `_archive/`, and
[factory/CONTEXT.md](factory/CONTEXT.md) is the way in. [AGENTS.md](AGENTS.md) describes how agents work here now,
and [CONTEXT.md](CONTEXT.md) maps the folders.

## Type checking

Run `npm run typecheck` to check all three runtimes: the Cloudflare web app, the local Case lab, and the Supabase Edge Function. No application code or model calls run during these checks.

- `npm run typecheck:web` first generates Cloudflare runtime declarations with Wrangler, then runs TypeScript. `wrangler.jsonc` pins the compatibility date already used by the Vite build; resource bindings remain in `vite.config.ts`. Regenerate the ignored `worker-configuration.d.ts` with `npm run cf:typegen` after configuration changes or a clean checkout.
- `npm run case:typecheck` checks the local browser app using its own browser and Node types.
- `npm run typecheck:functions` checks the Edge Function using the pinned Deno development dependency and `supabase/functions/deno.lock`. The first run downloads public type dependencies; it does not invoke the function or connect to a database. Deno-only sources are excluded from the web TypeScript project and checked here instead.

References: [Cloudflare runtime types](https://developers.cloudflare.com/workers/languages/typescript/), [Supabase development environment](https://supabase.com/docs/guides/functions/development-environment).

## Local SaaS Case lab

Run `npm run case:lab`, then open **http://127.0.0.1:4317**. This is a separate local Node/React app; the public replay worker is unchanged.

The journey is: observed conversion signal -> immutable evidence packet -> Gemini investigation -> trusted proposal eligibility -> **Approve and run this simulation** -> observed outcome -> owner closure. All company data and effects are **SIMULATED**. A real Gemini response is not evidence of real business impact.

- Choose a synthetic situation and open a Case. Source records show unique purchase intents, successful first payments, subscription activations, maturity and coverage.
- Investigate to run the existing isolated Gemini runner with a SaaS evidence packet. Only `gemini-3.5-flash-lite` and the `low` profile are supported. `GEMINI_API_KEY` stays in the host's environment or ignored `.env`.
- Review citations, competing explanations and eligibility reasons. Missing health evidence cannot produce an executable proposal even when the model recommends one.
- Exact approval records a grant and pending job together. Execution rechecks scope, versions, evidence, plan, expiry and pause, then commits the simulated transition and receipt together. Double clicks and restarts do not repeat it.
- Choose **Advance simulation and observe** to produce subsequent observations. Reloading never advances time. A receipt alone does not satisfy the outcome criterion.
- Close with recovery observed, close unresolved with a reason, or continue investigating. Late data retains the original measurement interval; a separately labelled later regression can reopen the Case.
- An expired or deferred proposal can be rechecked/refreshed from its existing finding without spending another model attempt. The refreshed proposal requires its own exact approval.

Synthetic parameters are versioned in `db/cases/measurement.mjs`: two 15-minute windows, at least 80 intents per cohort/window, 10 minutes to complete and 5 minutes for arrival. The sample incident is 80% -> 40%, with a stable assisted cohort. The follow-up target is baseline minus 5 percentage points in **both** windows, with stable controls. These are demonstration defaults, not a validated real-world detection policy.

Durable state lives in ignored `outputs/case-lab/cases.sqlite`; immutable per-attempt recordings are under `outputs/case-lab/recordings/`. Do not delete these to reset the attempt budget. The initial development allowance is **two attempts total**, failures included, persisted across restarts. Additional calls require an explicit owner budget decision. `node scripts/case-smoke.mjs` requests only the two named smoke Cases and reuses their existing records on rerun; it never approves an action.

Validation: `npm test`, `npm run lint`, `npm run case:typecheck`, `npm run case:build`. After that build, `node tests/helpers/case-browser.mjs` starts a separate offline browser harness at port 4318, with generated test answers and approvals labelled `fixture_surrogate`; it makes no model calls. The actual owner approval remains separate from those tests.

The local service binds only `127.0.0.1`, uses a same-origin request token, and rejects foreign Host/Origin requests. This first slice is for one trusted local owner; it is not a hosted multi-user authentication system. Adaptive tools, live company connectors, public deployment and model-quality claims remain outside this slice.
