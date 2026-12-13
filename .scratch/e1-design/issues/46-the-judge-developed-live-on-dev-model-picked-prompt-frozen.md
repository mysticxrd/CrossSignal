# 46: The judge developed live on dev, model picked, prompt frozen

**Design:** `.scratch/e1-design/23-judge-v2-design.md`

**What to build:** a settings probe (reasoning default vs off, cut-off rate), prompt development on `zai-org/GLM-5.3` against dev, then the same frozen prompt on GLM-5.3-Flash; the model picked by catch rate, false alarms and cost, and the prompt and model frozen in a commit. Expected and worst-case cost and ledger room stated before each live run;  settled for the whole task.

**Blocked by:** 45, 45F2 (owner, 2026-12-12: the next probe is compact-only, on the same 8 cause controls, against the three raw probes: 9 of 24 cut off)

**Status:** ready-for-agent

- [ ] Each live run's id, date, model, judge version, settled cost, per-judge score with counts and intervals, cut-off and flip rates, and every miss's critique are in the PR.
- [ ] The likeliest reason for missing the bar is written in notes.md before the first run and copied into the PR.
- [ ] The frozen judge version is committed before Codex's test is revealed.
