# 02b: Turn history and evidence delivery

**What to build:** Follow a run through attempts, retries and independent shortening invocations without treating a returned result as proof the model read it.

**Blocked by:** 02a

**Status:** ready-for-agent

- [ ] Associate intents, sends, replies or missing replies, calls, errors, refusals, nudges and forced proposals with their attempt.
- [ ] Match call ID and result text in verified later messages. Distinguish returned, added to history, included, reply recorded and no later request.
- [ ] Test restarts, incomplete runs and delivery distinctions with synthetic logs.
