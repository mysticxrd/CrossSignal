# More reasoning effort, then the newer model

The owner approved this on 2026-12-31 ("build"). Two questions, asked of the investigator as it stands:

1. Does more reasoning effort improve it? DeepSeek V4.1 Flash 1017 at low against 1017 at high.
2. Does the newer model add anything on top? 1017 at high against V4.1 Flash 1214 at high.

## Design

- Effort is pinned in `batch.json` beside the model, outside the harness version: harness ladder decision 8 makes it a
  model comparison, never a rung. A pin with no effort ran at low. Replay reads the effort and the card from the pin.
- The summary shortener runs on the batch's model and always at low, so only the investigation's effort changes.
- Caps stay frozen. High effort spends the same 8,192 output tokens, so a reply can be cut off before it acts. That is
  a real effect of the setting under this harness, and it is reported per arm. **Changed on 2026-12-31**, after 1214 at
  high tripped the probe's cut-off rule: all three arms run at 32,768 tokens a reply and 270 s a send, harness
  `892fda65be34` (ticket 03; the experiment log's amendment).
- `npm run e1:ops -- <folder> [--probe]` gives a batch's operational figures and names no outcome, because the owner is still
  reviewing dev-2 blind.

## Batches

Prompt version 3, one at a time, $14 in total, never past the ledger's ceiling. The first two probes ran at 8,192 tokens on
harness `6c948dc45ba6`; every other row needs `--output-limit 32768` and runs on harness `892fda65be34`.

| Batch | Model and effort | Runs | Cap |
|---|---|---|---|
| `probe-1017-high` | 1017 high | dev-01, 05, 09, 13, once each | $2.50 |
| `probe-1214-high` | 1214 high | the same four | $2.50 |
| `probe-1017-high-wide` | 1017 high, 32,768 tokens | the same four | $2.50 |
| `probe-1214-high-wide` | 1214 high, 32,768 tokens | the same four | $2.50 |
| `dev-3` | 1017 low, 32,768 tokens (also Fix 4's check) | 16 cases x 3 | $5.00 |
| `dev-3-high` | 1017 high, 32,768 tokens | 16 cases x 3 | $6.50 |
| `dev-3-1214-high` | 1214 high, 32,768 tokens | 16 cases x 3 | $6.50 |

The probe runs before the merge, the batches after it from main. The probe's stopping rules and the comparison's
decision rule are in `reports/e1/experiment-log.md`, "Effort and model comparison", committed before any run.

## Limits

- Results stay hidden until the owner says Phase 2 is finished. Until then only operational figures are reported.
- Only a big gain can be detected: with 16 cases x 3, about 11 more passes of 48 are needed for a 57 to 73% chance.
- Nebius serves 1214 at fp4 from eu-south1 and 1017 at fp8 from us-north1 (2026-12-31), so question 2 compares two
  Nebius offerings, not two sets of weights.

## Rejected

Reusing dev-2 as the low arm would save about $2.60. dev-2 ran an older harness, and the served 1017 build changed after
it (`e6e40bbc` on 2026-12-25, `9daa638d` on 2026-12-27), so effort would be mixed with both.
