# CrossSignal

CrossSignal is an AI agent that investigates revenue drops in simulated online stores.
It reads order and payment records and proposes a fix for a person to approve.

**[Open the recorded merchant demo](https://crosssignal-merchant-demo.hishamxrd.chatgpt.site/runs/merchant)**
· [Compare all three attempts](reports/merchant-demo/first-recording.md)
· [Run locally](docs/run-locally.md)

**Would you approve marking seven orders paid?** In the recording, Razorpay had collected
the money, but the store still showed those orders as pending. The agent used a comparison
report without opening the seven individual payment records. The orders account for about
₹27,247 of a ₹1,15,241 revenue gap. Updating them would leave the broken connection in place.

The demo shows the first attempt that met the display checks. On the same store, the second
attempt blamed most of the drop on fewer visitors and proposed capturing payments.
The third hit the reply limit before proposing a fix. These checks tell us which run we
can show. Three attempts on one handpicked store cannot tell us how often the agent is right.

## Why code writes the figures

I tried checking numbers after the agent wrote its explanation. In an
[offline test across eight simulated cases](reports/e1/figure-eval.md), the checker
flagged only 348 of 1,776 incorrect figures in prose (19.6%). It even accepted some
sentences that swapped hours and days.

I chose to have the agent name the report, rows and time period. [Code](e1/claims.mjs)
reads the value from evidence the agent saw. It resolved all 55 valid references and
rejected all 165 broken ones, covering invented references, missing rows and wrong units.

The agent can still pick the wrong evidence. A correct count of visitors so far today
cannot establish that demand fell compared with a full day last week.

![How it works: sales drop, the AI reads records, proposes one fix, a person approves, code applies it](docs/images/how-it-works.svg)

## The problem

A customer pays, but the store marks the order as failed. The money waits uncaptured, and the sale can be lost.

This is a real bug report in Razorpay's WooCommerce plugin:
[#670](https://github.com/razorpay/razorpay-woocommerce/issues/670). A related one is
[#664](https://github.com/razorpay/razorpay-woocommerce/issues/664). CrossSignal rebuilds both in a simulated store,
mixes them with lookalike causes, and tests if an AI agent can tell them apart.

## How the agent compared with simple rules

On 16 simulated development cases, the [rules script](reports/e1/checklist.md) solved
14. The agent solved 2 in the first batch and 5 in the second. A case counts only
when all three attempts pass.

![Cases solved out of 16: simple rules 14, AI batch 1 2, AI batch 2 5. Unsafe AI runs fell from 6 to 0](docs/images/results.svg)

The agent passed 19 of 48 planned runs in batch 1 and 23 of 48 in batch 2.
Six runs in batch 2 went unscored after provider timeouts. Two prompt changes ran
together and the grader began accepting a valid rollback. We can't attribute the
gain to any one change. Neither prompt change met its prewritten criteria.

Two examples from the [experiment log](reports/e1/experiment-log.md) show what went wrong.

- **An incomplete fix.** I clarified that the alert covers 24 hours even when the
  incident began earlier. On `dev-09`, the agent still proposed marking only 22 of
  43 affected orders paid in all three attempts. It identified the cause each time.
- **Rejected proposals.** With text limits in the prompt, seven runs ended with a malformed
  proposal, down from nine. The target was at most one. When only the summary is too
  long, the next experiment gives the model up to three tries to shorten it.
  Code checks the length and rejects new numbers or record IDs.
  Extra calls cost money, and the benefit is unproven.

These development runs leave open whether the agent beats the rules on unseen cases
or helps a real merchant. No live payments are involved.

[Batch 1](https://github.com/mysticxrd/CrossSignal/pull/127) ·
[Earlier results](reports/earlier-results.md) · [Mistake types](docs/mistake-types.md) ·
[Design decisions](docs/adr/)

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
