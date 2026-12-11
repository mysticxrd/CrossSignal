# 45: The score per judge, with intervals

**Design:** `.scratch/e1-design/23-judge-v2-design.md`

**What to build:** controls are scored per judge with an error as the positive class: catch rate and false alarms with counts and Wilson 95% intervals, untested levels named, cut-off and flip rates, thin catches, and the figure check's catch and false-alarm rates. The agreement report switches to the same convention, and GLOSSARY.md says so. v1's control file and loader are retired.

**Blocked by:** 42, 43, 44

**Status:** ready-for-agent

- [ ] On fixture verdicts the score prints each judge's catch and false alarms with counts and intervals and passes or fails the design's bar.
- [ ] A level with fewer than 10 errors or 10 clean controls prints "untested".
- [ ] Flip rate counts sends to rule out cache hits; cut-offs are counted apart from transport errors.
- [ ] Agreement prints TPR as unfaithful runs caught; GLOSSARY.md defines catch rate, false alarm and the positive class.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` pass.
