# 11: `propose`: schema, kind of action, rupees

**What to build:** `propose` takes cause, evidence, up to 6 effects, asks and side findings in a strict schema. Code derives the kind of action and prices the rupees from the effects' targets. `price_orders` (moved here from ticket 10, spec F9) previews that same pricing mid-run, and the toolset reaches its 21 tools.

**Blocked by:** 10b: `wait` moves the case clock, and one toolset hash covers every tool

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`): 11a: `propose` records a proposal, and code names its kind and prices it · 11b: `price_orders` previews the same pricing, and the toolset reaches 21 tools.

- [ ] A set matching no kind is "mixed" and fails.
- [ ] The pricing formula matches the answer key's pricing.
- [ ] Asks never also target an order.
- [ ] `price_orders` and `propose` price the same orders the same way.
- [ ] The toolset lists exactly 21 tools.
- [ ] `npm test` and `npm run lint` pass.
