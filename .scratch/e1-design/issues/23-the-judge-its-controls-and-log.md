# 23: The judge, its controls and log

**What to build:** GLM-5.3-Flash judges summaries with three binary calls under `judge:` ledger ids; it never sees the key. Its agreement with the owner's labels is reported beside its control score (section 9 decision 10).

**Blocked by:** 20: A batch runner that never runs a run twice; 21: Annotation view and query CLI (the labels file the agreement reads)

**Rebuilt as v2:** `.scratch/e1-design/23-judge-v2-design.md`, tickets 42-47; 47 marks this ticket done only if a judge meets the v2 bar on the sealed test.

**Status:** ready-for-agent

- [ ] >=9/10 on the 20 control fixtures. Built and run: GLM-5.3-Flash misses the bar, coherent 9/10 and planted 6/10 on the committed judge (run judge-controls-2026-12-11-01; 9/10 and 8/10 on an earlier edition, judge-controls-2026-12-10-02); the fallback to `zai-org/GLM-5.3` is the owner's call. The ticket stays open until a judge passes.
- [x] Given the owner's `faithful` labels (ticket 21's `annotate --faithful`) for batch 1's 20 judged runs, the report shows TPR and TNR, each with its counts (e.g. 4/5), and every disagreement by run id. The fallback to `zai-org/GLM-5.3` stays the owner's call on these numbers.
- [x] A judge call over the ceiling leaves the run not judged.
- [x] `npm test` and `npm run lint` pass.
