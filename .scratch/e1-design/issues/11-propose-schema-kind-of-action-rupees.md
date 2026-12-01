# 11: `propose`: schema, kind of action, rupees

**What to build:** `propose` takes cause, evidence, up to 6 effects, asks and side findings in a strict schema. Code derives the kind of action and prices the rupees from the effects' targets. `price_orders` (moved here from ticket 10, spec F9) previews that same pricing mid-run, and the toolset reaches its 21 tools.

**Blocked by:** 10b: `wait` moves the case clock, and one toolset hash covers every tool

**Status:** done

**Slices** (one ticket and one PR each, each built on `origin/main`): 11a: `propose` records a proposal, and code names its kind and prices it · 11b: `price_orders` previews the same pricing, and the toolset reaches 21 tools.

- [x] A set matching no kind is "mixed" and fails.
- [x] The pricing formula matches the answer key's pricing.
- [x] Asks never also target an order.
- [x] `price_orders` and `propose` price the same orders the same way.
- [x] The toolset lists exactly 21 tools.
- [x] `npm test` and `npm run lint` pass.
