# 31b: Results from a batch's run logs

**Slice of:** 31: The generated result block

**What to build:** `npm run e1:results -- <batch>` grades every scored run log of a batch folder and writes `reports/e1/results-<batch>.json`, each run's head bound to the committed export manifest; the block's development agent line reads it (pass^3 with its CI, thin passes, cost per log and per passing run, batch id, reconciliation date).

**Blocked by:** 31a: The result block, its markers and `--check`, before batch 1

**Status:** done

- [x] An offline stub-provider batch, exported, gives a results file and a rendered agent line; its cost comes from the run logs, including recorded spend on void and crashed attempts.
- [x] The command writes a results file only when the manifest and its proof are present and every run head matches.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
