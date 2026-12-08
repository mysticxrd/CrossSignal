# 31a: The result block, its markers and `--check`, before batch 1

**Slice of:** 31: The generated result block

**What to build:** `e1/result-block.mjs`, `renderResultBlock(inputs)`: a pure function of the pre-registration, the scoreboard, results files and ledger corrections, giving the block in its state (before batch 1, development, held-out), the thin rule (decision A) and the result template the numbers choose. `scripts/e1-result-block.mjs` writes it between the `<!-- e1-result:start -->` and `<!-- e1-result:end -->` markers in `README.md`; `--check` compares and runs inside `npm run lint`.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `--check` fails a hand edit to any number in the block.
- [x] The thin label appears at 2 of 10 thin passes and not at 1 of 10; a thin failing run never counts.
- [x] Win, not-a-win and worse fixtures each pick their template; the same bytes under another `TZ` and `LANG`.
- [x] Before batch 1 the block shows no agent figure.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
