# 28c: `npm run e1:lab` drives a session from the browser

**Slice of:** 28: Live lab, renderer and approval card

**What to build:** `scripts/e1-lab.mjs` on 127.0.0.1: a development case's world, a code-policy investigator, `GET /` renders the view, `POST /advance`, `POST /decide` (run id, the notice's priced hash, confirmed escalations) and `POST /stop` run in the background while the page refreshes once a second; the last error is shown; a restart reopens the session on its log.

**Blocked by:** 28b: The approval card, end state first

**Status:** ready-for-agent

- [ ] An HTTP test drives a session to a proposal and approves it with the notice's hash; a second decision is refused; the server binds 127.0.0.1 only.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
