# 40: An over-length summary is shortened by up to three measured calls

**Design:** `.scratch/e1-design/39-41-summary-shortener-design.md`

**What to build:** when a proposal's only problem is a summary over its limit, the loop sends that summary alone to
the batch's model (frozen prompt in `e1/shorten.mjs`, target 80%), reserved in the shared ledger, up to 3 times; code
accepts a reply of at most the limit that adds no number or record id. Accepted, propose runs on the rewritten
arguments and the run ends `proposed` with `summary_shortened` on its proposal event; otherwise today's refusal. No
counted call, no proposal attempt. The run view shows both texts. Loop and harness versions move.

**Blocked by:** 39: A refused proposal lists every failing field

**Status:** ready-for-agent

- [ ] A recorded over-length proposal runs through `runLoop` on a fetch stub with no paid send: accepted on try 1 and
      on try 3; three failures end in one `proposal_retry` and the listing refusal; a reply adding a number is
      rejected.
- [ ] Each shortener send is reserved and settled in the ledger, counts in the run's spend, and leaves the call count
      unchanged.
- [ ] The run log replays as `reproduced`.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
