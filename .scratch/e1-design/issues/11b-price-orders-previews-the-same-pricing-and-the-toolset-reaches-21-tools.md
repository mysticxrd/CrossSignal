# 11b: `price_orders` previews the same pricing, and the toolset reaches 21 tools

**Slice of:** 11: `propose`: schema, kind of action, rupees

**What to build:** `price_orders` (spec F9) previews mid-run what `propose` would price for a set of effects, through the same `pricing.mjs` functions, without ending the run. The toolset reaches the spec's 21 tools.

**Blocked by:** 11a: `propose` records a proposal, and code names its kind and prices it

**Status:** done

- [x] `price_orders` and `propose` price the same orders the same way.
- [x] The toolset lists exactly 21 tools.
- [x] `npm test` and `npm run lint` pass.
