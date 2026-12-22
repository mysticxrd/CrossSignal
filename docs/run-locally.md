# Run CrossSignal locally

Moved from the [README](../README.md) unchanged: commands, folders, type checking and the Case lab.

## Commands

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
