# 06: Other causes and the 16 development answer keys

**What to build:** The world can inject a gateway outage, a bad deploy, a traffic drop and #664, with the public issue texts. The 16 development cases and their answer keys are generated and hashed. A cause keeps acting in the future days until an approved fix lands, then stops from that hour (Fix F7).

**Blocked by:** 05: Payment causes: #670, late authorization, webhook, messages, decoys

**Status:** ready-for-agent

**Slices** (one ticket and one PR each, each built on `origin/main`; spec F10): 06a: Answer keys for the 12 cases the world builds, and the no-cause window split · 06b: A UPI or bank outage, with background payment failures · 06c: A traffic drop · 06d: A bad deploy breaks one segment · 06e: A fix stops its cause from the hour it lands.

- [ ] Every cause's injection crosses the trigger.
- [ ] The counterfactual check passes on all 16 development cases.
- [ ] Answer-key hashes are committed.
- [ ] `npm test` and `npm run lint` pass.
