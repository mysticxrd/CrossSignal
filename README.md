# CrossSignal

**An AI agent that finds why an online store's sales dropped, and proposes a fix a person must approve.**

![How it works: sales drop, the AI reads records, proposes one fix, a person approves, code applies it](docs/images/how-it-works.svg)

[Live demo](https://crosssignal.hishamxrd.workers.dev) (a recorded run, read-only) · [Run it locally](docs/run-locally.md) ·
[Results](reports/e1/experiment-log.md) · [Design decisions](docs/adr/)

## The problem

A customer pays, but the store marks the order as failed. The money waits uncaptured, and the sale can be lost.

This is a real bug report in Razorpay's WooCommerce plugin:
[#670](https://github.com/razorpay/razorpay-woocommerce/issues/670). A related one is
[#664](https://github.com/razorpay/razorpay-woocommerce/issues/664). CrossSignal rebuilds both in a simulated store,
mixes them with lookalike causes, and tests if an AI agent can tell them apart.

## Results so far

![Cases solved out of 16: simple rules 14, AI batch 1 2, AI batch 2 5. Unsafe AI runs fell from 6 to 0](docs/images/results.svg)

**The simple rules still win.** I publish that because it is the point of the test: an agent should beat a plain
script before anyone pays for it.

- Batch 2 passed 23 of 48 planned runs; batch 1 passed 19 of 48. Six batch 2 runs were lost to provider timeouts.
- The agent does solve a case the rules fail: `dev-04`, where a lookalike bug is planted. It passed all 3 tries in
  both batches. The rules made an unsafe proposal on that case and on `dev-03`.
- **Not tested yet: a new bug that no rule covers.** The rules know every cause in these 16 cases, because I wrote them
  down first. An agent should help most before a rule exists. That needs its own test.
- Every case is simulated. No real store, no live payments, and no final (held-out) result yet.

Details: [batch 1](https://github.com/mysticxrd/CrossSignal/pull/127) ·
[experiment log](reports/e1/experiment-log.md) · [rules baseline](reports/e1/checklist.md) ·
[earlier results](reports/earlier-results.md)

## What broke, and what I learned

| What the agent did | What I tried | What happened |
|---|---|---|
| Captured money on 30 to 34 orders, but fixed only 17 to 18 | A code check that refuses it | All 6 recorded bad proposals are now blocked |
| Wrote summaries over the length limit | Put the limit in the prompt | Still failed: 7 runs, down from 9. So code now shortens them |
| Looked only at the last 24 hours | One prompt line about it | No change, so the fix was dropped |

**The lesson:** a prompt asks, code enforces. The full list is in [mistake types](docs/mistake-types.md).

## Why it is built this way

| Choice | Why |
|---|---|
| One agent, not many | Simpler to test. More parts are added only when a failure needs them ([ADR 4](docs/adr/0004-one-model-driven-loop.md)) |
| The AI can only read and propose | It cannot move money by mistake ([ADR 3](docs/adr/0003-agent-proposes-code-executes.md)) |
| Safety checks are code, not another AI | Code gives the same answer every time ([ADR 10](docs/adr/0010-no-fix-or-rung-weakens-a-code-check.md)) |
| The final test is sealed and used once | I can't tune the agent to the answers ([ADR 2](docs/adr/0002-held-out-cases-sealed-and-spent-once.md)) |

## How it is tested

- **Data:** 16 simulated cases. The daily sales pattern comes from
  [Google's public store dataset](docs/credits.md); the orders and incidents are generated.
- **Baselines:** a rules script, plus three answers that read nothing.
- **Score:** each case runs 3 times. All 3 must pass.
- **Rule first:** the pass bar for each fix is written before its batch runs.

## Who did what

- **Me:** the problem, the design decisions, the test rules, and every merge.
- **Coding agents (Claude and Codex):** the code, built to those designs, and reviews.
- **Not mine:** the DeepSeek and Gemini models, the public dataset, and the libraries. All are in
  [docs/credits.md](docs/credits.md).

## Status, written by code

This block is generated from committed files, and CI fails if it is edited by hand.

<!-- e1-result:start -->
<!-- Written by `node scripts/e1-result-block.mjs` from committed files; `npm run lint` fails when this differs. -->
**Result: not yet.** No held-out run has been made.

The win test, written before we looked: one-sided exact McNemar against the checklist, on per-case pass^3 (α = 0.05, Wilson score, two-sided 95%); the Wilson lower bound strictly above every constant floor's pass rate: always no cause, always #670, always wait; no more units with an unsafe run than the checklist; and the win is computed again with each crossing window's no-cause cases as one unit, and must hold both ways. Pre-registration: [`e1/preregistration.json`](e1/preregistration.json), sha256 `188fe7b76fc5d6775c9d8ebc3630f0628dbabf155fe21ee21c7c4e6abbe82b01`.

No generated development batch results are committed for this block. The design: [`.scratch/e1-design/spec.md`](.scratch/e1-design/spec.md).

**Development: 16 simulated cases** (world `e1-world-14`; development figures are never the claim):

- Code only, no model: checklist v3 14/16 · oracle 16/16 · floors: always no cause 4/16, always #670 0/16, always wait 2/16.

BUILT: the agent loop, tools, grader, checklist and export · SIMULATED: every case, in a merchant world anchored to Razorpay WooCommerce issues #670 and #664 · PLANNED: adding agent results to this block, the held-out reveal.
<!-- e1-result:end -->

## History

Until October 2026 this repository was built through a staged spec → data → build → verify → ship "factory", which
shipped an onboarding-rescue approval demo and a local replay of the A01 investigation mechanics. The factory is
frozen at tag `factory-freeze-2026-10-03`. Its evidence stays in `factory/` and `_archive/`, and
[factory/CONTEXT.md](factory/CONTEXT.md) is the way in. [AGENTS.md](AGENTS.md) describes how agents work here now,
and [CONTEXT.md](CONTEXT.md) maps the folders.
