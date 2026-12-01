# 10: Checks, `wait` and the toolset hash

**What to build:** The five checks return numbers, never verdicts; `wait` moves the case clock; one toolset hash covers every tool (Fix F4). `price_orders` moved to ticket 11, which owns the pricing it previews (spec F9).

**Blocked by:** 08: Razorpay and dashboard read tools; 09: WooCommerce, GA4, deploy, issue and message tools

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`): 10a: The five checks give numbers, never verdicts · 10b: `wait` moves the case clock, and one toolset hash covers every tool.

- [ ] A lint fails any output holding a cause name or a word like "anomaly".
- [ ] `wait` never passes the 7 hidden days.
- [ ] The toolset's hash changes when any schema changes; it reaches 21 tools in ticket 11.
- [ ] `npm test` and `npm run lint` pass.
