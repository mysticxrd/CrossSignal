# 34: Prompt version 2: length limits and a wait reserve

**What to build:** prompt version 2 in `e1/prompt.mjs`, a rung-0 fix from development batch 1's logs (owner's scope: "length limits in the prompt, keep calls for wait and propose"):
- "What a proposal holds" states every text limit propose enforces, with an aim at 70% of it (summary 1,000/700, cause_note 280/190, a side finding's summary 280/190, an ask's reason 140/90), and gains its missing `cause_note` line.
- A refused propose names only its first broken field, so the prompt says to mend every field over its limit.
- Propose needs no kept call; a wait needs at least 6 (the wait, then one reply of 5 reads).
- The capture and mark-paid effect lines state the executor's `capture_without_mark_paid` refusal (PR 128) and that mark-paid leaves a processing order as it is.
- Version 1's text is frozen in `e1/prompt-v1.json`, so a replay of a dev-1 log picks the prompt its batch pinned.
- The experiment log the ladder names starts at `reports/e1/experiment-log.md` with this fix and its decision rule.

No refusal at propose time for a capture without mark-paid: a refusal there buys a retry that hides the first proposal from the grader (ADR 0005, ladder decision 7).

**Blocked by:** None - can start immediately

**Status:** done

- [x] Each text limit the prompt states is the one the propose tool refuses past (tested by calling the tool), so the toolset version does not move.
- [x] The leak scanner and the banned-word test pass on the new text.
- [x] Version 1's frozen text hashes to dev-1's prompt version and rebuilds its harness version; a replay picks it for a dev-1 pin.
- [x] Every dev-1 log replays with the same status before and after (local logs, reported in the PR).
- [x] `npm run verify:e1` matches the committed scoreboard unchanged.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
