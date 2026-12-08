# 31: The generated result block

**What to build:** Results are generated from the run logs; the headline carries "partly on thin evidence" when thin passes exceed 10%.

**Design:** `.scratch/e1-design/31-result-block-design.md`

**Slices** (one ticket and one PR each, each built on `origin/main`): 31a: The result block, its markers and `--check`, before batch 1 · 31b: Results from a batch's run logs.

**Blocked by:** 26: Statistics and the pre-registration file; 29: Export mask, manifest and timestamp

**Status:** done

- [x] `--check` fails a hand-edited number.
- [x] The thin label appears when the fixture crosses 10%.
- [x] `npm test` and `npm run lint` pass.
