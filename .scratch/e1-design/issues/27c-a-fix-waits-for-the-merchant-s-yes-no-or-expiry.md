# 27c: A fix waits for the merchant's yes, no or expiry

**Slice of:** 27: Session log, notices and inbox

**What to build:** A proposal with effects sends the urgent proposal notice carrying its priced proposal and hash (escalations say "needs a second confirmation"), sets the 6 h warning (skipped when it lives under 6 h) and the expiry timer. A person's yes executes and verifies: completed sends nothing, partially applied or `mismatch` is urgent, and the watch runs either way. A no closes `rejected`. Expiry, or a born-expired proposal, writes code's no (`code-lapse`), sends the urgent expired notice and closes `expired`; any other code no sends the failure notice and closes `failed`. The masked customer outbox lists customer updates as "customer of order #N".

**Blocked by:** 27b: No cause, wait and the watch close a dip

**Status:** ready-for-agent

- [ ] Lifecycle tests: closes `rejected`; closes `expired` at expiry and when born expired; the 6 h warning fires once, and not for a proposal born under 6 h; the run log's priced proposal hashes to the notice's.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
