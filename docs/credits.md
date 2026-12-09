# Credits

Every public source CrossSignal's E1 world and design use: the data and bug reports the world is built on, the docs
its tool shapes follow, the services that stamp and serve its proofs, the models and libraries, and the ideas it
took. "Direct" means taken as the source states it; "adapted" means changed, and the row says how; "followed" means
a shape or format copied from documentation; "data" means rows read as they are. The world is simulated: no row
here means a Razorpay, WooCommerce or Google system was called by an E1 run. Each link was read on its "Checked on"
date; `node scripts/e1-credits-links.mjs` fetches them all again. `tests/e1-credits.test.mjs` fails when the E1 code
names a host this page doesn't credit.

## Data and bug reports

| Source | What CrossSignal took | Direct or adapted | Link | Checked on |
|---|---|---|---|---|
| Google Analytics 4 sample ecommerce dataset, Google Merchandise Store (`bigquery-public-data.ga4_obfuscated_sample_ecommerce`), by Google, CC BY 4.0 | The world's daily rhythm: GA4's days 2 Nov to 13 Dec 2020 (sessions, add to cart, checkout, transactions, revenue), shifted 313 weeks into 2026 and turned into hourly orders whose daily total equals GA4's revenue in rupees. Google calls the data obfuscated, with placeholder values and limited internal consistency. Exported once by [`data/ga4-merch/daily.sql`](../data/ga4-merch/daily.sql) | data, adapted (shifted in time, converted to INR, split into orders) | [dataset page](https://developers.google.com/analytics/bigquery/web-ecommerce-demo-dataset) | 2026-12-09 |
| Razorpay WooCommerce plugin issue #670, "[4.8.8] Payment Action "Authorize": the webhook cron marks orders Failed although the payment is authorized", filed by [terminalstate](https://github.com/terminalstate) | The world's main cause: plugin 4.8.8 on authorize-only capture, its cron marking authorized orders failed while the money waits uncaptured | adapted (simulated orders, not the reporter's store) | [issue #670](https://github.com/razorpay/razorpay-woocommerce/issues/670) | 2026-12-09 |
| Razorpay WooCommerce plugin issue #664, "Webhook delivery order changes the final order state: a refund arriving before the authorization settles is silently dropped", filed by [jasuuucreates](https://github.com/jasuuucreates) | The first lookalike decoy: refunds in Razorpay on orders WooCommerce still keeps as paid | adapted (simulated orders, not the reporter's store) | [issue #664](https://github.com/razorpay/razorpay-woocommerce/issues/664) | 2026-12-09 |

Both issues were chosen as well-made public reports to anchor the world; neither reporter is connected to
CrossSignal. Every customer message in the world is written for it ([`e1/message-bank.mjs`](../e1/message-bank.mjs)).

## Docs the tool shapes follow

Each fixture records the pages read, the fields copied and the date they were checked; the tool tests hold the tools
to them.

| Source | What CrossSignal took | Direct or adapted | Link | Checked on |
|---|---|---|---|---|
| Razorpay API and webhook docs | Payment, order and refund entities and field formats; capture settings (the capture window); webhook events, delivery and retries. Fixture: [`razorpay-docs.json`](../tests/fixtures/razorpay-docs.json) | followed | [payments API](https://razorpay.com/docs/api/payments/fetch-all-payments/) · [capture settings](https://razorpay.com/docs/payments/payments/capture-settings/) · [webhooks](https://razorpay.com/docs/webhooks/) | 2026-12-09 |
| Razorpay MCP server, by Razorpay, MIT | The four Razorpay tools' names (`fetch_all_payments`, `fetch_payment`, `fetch_order_payments`, `fetch_all_refunds`), and which dashboard views have no public API | followed (names only; no code used) | [razorpay/razorpay-mcp-server](https://github.com/razorpay/razorpay-mcp-server) | 2026-12-09 |
| WooCommerce REST API v3 docs, and WooCommerce's order code | Orders, order notes and system status shapes; `X-WP-Total` paging; order statuses. Fixture: [`woocommerce-docs.json`](../tests/fixtures/woocommerce-docs.json) | followed | [REST API docs](https://woocommerce.github.io/woocommerce-rest-api-docs/) · [woocommerce.com](https://woocommerce.com/) | 2026-12-09 |
| Razorpay WooCommerce plugin source, `woo-razorpay.php`, by Razorpay, GPL-2.0 | The order notes the plugin writes and when (for example the Razorpay order note at checkout) | followed (behaviour described; no code copied) | [woo-razorpay.php](https://github.com/razorpay/razorpay-woocommerce/blob/master/woo-razorpay.php) | 2026-12-09 |
| GA4 Data API docs | `ga4_run_report`'s answer, shaped as `properties.runReport` returns it. Fixture: [`ga4-docs.json`](../tests/fixtures/ga4-docs.json) | followed | [runReport](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport) | 2026-12-09 |
| GitHub REST API docs | `list_deploys` (deployments) and `search_plugin_issues` (issue search). Fixture: [`github-docs.json`](../tests/fixtures/github-docs.json) | followed | [deployments](https://docs.github.com/en/rest/deployments/deployments?apiVersion=2022-11-28#list-deployments) · [issue search](https://docs.github.com/en/rest/search/search?apiVersion=2022-11-28#search-issues-and-pull-requests) | 2026-12-09 |

## Proofs and replays

| Source | What CrossSignal took | Direct or adapted | Link | Checked on |
|---|---|---|---|---|
| OpenTimestamps, its proof format and reference client | `.ots` proofs that put each batch manifest's sha256 in Bitcoin, read and written by [`db/ots.mjs`](../db/ots.mjs) in the client's format, asking only the calendars on the client's default list | followed (format and calendar list; no code used) | [opentimestamps.org](https://opentimestamps.org) · [client](https://github.com/opentimestamps/opentimestamps-client) | 2026-12-09 |
| The public OpenTimestamps calendars, run by OpenTimestamps, Eternity Wall and Catallaxy | Stamping and upgrading proofs: a.pool.opentimestamps.org, b.pool.opentimestamps.org, a.pool.eternitywall.com, ots.btc.catallaxy.com | used | [a.pool.opentimestamps.org](https://a.pool.opentimestamps.org) | 2026-12-09 |
| Bitcoin block explorers: mempool.space and Blockstream's Esplora | Block headers to check a proof's merkle root; the replay page's link to the stamping block | used | [mempool.space API](https://mempool.space/docs/api/rest) · [Esplora API](https://github.com/Blockstream/esplora/blob/master/API.md) (blockstream.info) | 2026-12-09 |

## Models and libraries

| Source | What CrossSignal took | Direct or adapted | Link | Checked on |
|---|---|---|---|---|
| DeepSeek-V4.1-Flash-1017, by DeepSeek, MIT | The agent's model | used | [model card](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017) | 2026-12-09 |
| GLM-5.3-Flash, by Z.ai, MIT | The summary judge's model (planned; not yet run) | used | [model card](https://huggingface.co/zai-org/GLM-5.3-Flash) | 2026-12-09 |
| Nebius Token Factory | Serves both models; its public model list is the source of the [price cards](../e1/price-cards/) | used | [Token Factory](https://tokenfactory.nebius.com) · [models list](https://tokenfactory.nebius.com/api/public/models_info) | 2026-12-09 |
| fast-check, by Nicolas Dubien, MIT | The property tests on development cases | used | [fast-check](https://github.com/dubzzz/fast-check) | 2026-12-09 |

## Ideas and methods

| Source | What CrossSignal took | Direct or adapted | Link | Checked on |
|---|---|---|---|---|
| Hamel Husain and Shreya Shankar, "AI Evals: Everything You Need to Know" (evals FAQ) | Error analysis before metrics; binary pass/fail; code checks before a judge; how to evaluate agentic workflows | adapted | [evals FAQ](https://hamel.dev/blog/posts/evals-faq/) | 2026-12-09 |
| Hamel Husain, "A Field Guide to Rapidly Improving AI Products" | A custom viewer for reading runs, one-click verdicts and hotkeys over long forms | adapted (the replay page and lab) | [field guide](https://hamel.dev/blog/posts/field-guide/) | 2026-12-09 |
| Yao et al., "τ-bench" (arXiv 2406.12045) | pass^k: the chance all k independent runs of a task pass, averaged over tasks. E1's pass^3 is its n = k case | direct | [arXiv 2406.12045](https://arxiv.org/abs/2406.12045) | 2026-12-09 |
| "How To Test AI Agents With Simulations", Raindrop's CTO on Hamel Husain's channel | Three runs per case (k = 3); a simulated world; the "Swiss cheese" picture, which [ADR 0001](adr/0001-generated-merchant-world.md) weighs and rejects for an LLM-run world | adapted | [talk](https://www.youtube.com/watch?v=eLkESCLvvAs) | 2026-12-09 |
| Addy Osmani, "How the Claude Code team thinks about verification" (claude.dev, 16 Nov 2026) | Direct: property tests, the tolerant diff, the verify smoke test. Adapted: observe before enforce, old run logs must still load, a change can't modify its own checks | direct and adapted | [article](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/) | 2026-12-09 |
| Razorpay, "Razorpay Agent Studio: Principles, Guardrails, and Merchant Control" (Sarang S babu, 30 Mar 2026) | Escalation "typically on WhatsApp" (planned here), review-first mode, "double confirmation" for irreversible actions, "One tap. Immediate." to turn an agent off, errors caught "both before and after execution". "A no is a no" is about customer opt-out under consent rules, and is credited only as that | adapted | [blog post](https://razorpay.com/blog/razorpay-agent-studio-principles-guardrails-and-merchant-control/) | 2026-12-09 |
| Razorpay Agent Studio Terms and Conditions, s.3.15 "Pause and Override" | A pause stops new runs, not one in progress: the stop control's scope | adapted | [terms](https://razorpay.com/tnc/agent-studio/) | 2026-12-09 |
| Anthropic, "Building effective agents" (19 Dec 2024) | Stopping conditions such as a maximum number of iterations; add complexity only when it measurably helps | direct | [post](https://www.anthropic.com/research/building-effective-agents) | 2026-12-09 |
| Anthropic, "Effective context engineering for AI agents" (29 Sep 2025) | Compaction and sub-agents are for work beyond the context window, so neither is on E1's v1 ladder | adapted | [post](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) | 2026-12-09 |
| Hines et al., "Defending Against Indirect Prompt Injection Attacks With Spotlighting" (Microsoft, arXiv 2403.14720) | Datamarking untrusted text as a harness rung; instructions alone barely help | adapted | [arXiv 2403.14720](https://arxiv.org/abs/2403.14720) | 2026-12-09 |
| Fagerland, Lydersen and Laake, "The McNemar test for binary matched-pairs data" (BMC Med Res Methodol 13:91, 2013) | The exact McNemar test is conservative; mid-p is the named alternative | direct | [paper](https://doi.org/10.1186/1471-2288-13-91) | 2026-12-09 |
| Evan Miller, "Adding Error Bars to Evals" (arXiv 2411.00640) | Cluster by question and test paired per-question differences | direct | [arXiv 2411.00640](https://arxiv.org/abs/2411.00640) | 2026-12-09 |
| McNemar (1947), Wilson (1927), Holm (1979) | The win test's exact McNemar test, its Wilson score bound, and the ladder's Holm correction, written out in [`e1/stats.mjs`](../e1/stats.mjs) | direct | [McNemar](https://doi.org/10.1007/BF02295996) · [Wilson](https://doi.org/10.1080/01621459.1927.10502953) · [Holm](https://www.jstor.org/stable/4615733) | 2026-12-09 |
| OpenTelemetry semantic conventions for generative AI | The run log keeps every field the agent, chat and tool spans require or recommend, so a run maps to `invoke_agent`, `chat` and `execute_tool` spans | followed | [GenAI conventions](https://github.com/open-telemetry/semantic-conventions-genai) | 2026-12-09 |
| Sean's AI Stories, "You Can Learn AI Agent Observability & Eval In 20 Min" | Direct: observability as camera and evaluation as referee, the trace-to-gate pipeline, runtime checks and a CI release gate, agents reading raw run logs. Adapted: stub-model replay, run-log cardinality, the spend reconciliation | direct and adapted | [video](https://www.youtube.com/watch?v=YkhmBOctzWE) | 2026-12-09 |
| Temporal, durable timers and history replay | A re-check on a durable case-clock timer; the log as the history that replay tests code against | adapted | [timers](https://docs.temporal.io/workflow-execution/timers-delays) | 2026-12-09 |
