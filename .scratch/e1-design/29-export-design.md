# Ticket 29: the export's mask, manifest and timestamp

Settled 2026-12-08 ("build"). Section 7 decisions 9-11 and ADR 0007's consequences. Ticket 29 splits into 29a
(mask, manifest and leak refusal) and 29b (the manifest's timestamp).

## Control flow

1. `npm run e1:export -- <batch> [--check] [--out <dir>]` reads every run log in `outputs/e1-runlogs/<batch>/`
   (`logFiles`: simulator journals stay private, `sim-journals` overrules). Each file passes `readRecording`
   (chain and cardinality), has `world: "simulated"`, a development case id (no held-out run before the reveal),
   a unique plain run id and the batch typed; anything else refuses the export. Input file names stay private: each
   copy is published as `<run_id>.jsonl` (the replay fixtures are named by role).
2. The mask (`MASK_VERSION` 1) replaces every email and phone shape inside every string value, wherever it sits:
   result text, reasoning, content, tool arguments, event fields. `t•••••@example.com`; `71•••••643`, or
   `+91 98•••••321` when the original carried +91. It is a pure function of the value, so the same within a run.
   Names, object keys and numbers are kept (`mask-names` overrules). The copy is re-chained; its header gains
   `masked { mask_version, original_head, original_sha256 }`. Hashes inside events still describe the original.
3. The leak check reads the final bytes of every output: each masked file, the manifest and the file names.
   Shapes: email, Indian phone (no letter or digit on either side, so hashes and op keys never match), `AIza…`,
   `sk-…`, `Bearer <token>`, an `Authorization` header, JWT, the exact values of the provider keys when set, absolute paths
   and the OS username (unless it is a common word such as `user`). Known values: every whole email or phone under an `email` or `phone` key in the original, JSON-in-string results
   included, with phones also checked with spaces and hyphens collapsed. A hit names the file, line and kind,
   never the value.
4. Any refusal stops the whole batch and writes nothing (`whole-batch`; `per-file`, `redact-digits` overrule).
   Masked files are written to a temporary sibling and renamed to `outputs/e1-export/<batch>/`; the manifest
   `reports/e1/runlogs-<batch>.json` is written last. It holds `schema`, `batch`, `mask_version` and per run
   `run_id, case_id, set, status, original {sha256, head, bytes}, masked {sha256, head, bytes}`, and no date
   (`date-field` overrules), so the same logs always give the same bytes. A rerun with the same bytes prints
   "unchanged"; different bytes are refused. `--check` re-exports in memory against the committed manifest.
5. 29b: `--stamp` sends only the manifest's sha256, salted, to the OpenTimestamps calendars and writes
   `runlogs-<batch>.json.ots`; `--upgrade` adds the Bitcoin attestation once an explorer's merkle root confirms it.
   The time is the proof, not a field, and no dated summary file sits beside it (`stamps-summary` overrules): the
   Bitcoin block's time is read from the proof. A manifest whose bytes differ from its proof is refused by `--stamp`,
   `--upgrade`, `--check` and the export; it is restored from git, never re-stamped. Fewer than two answering
   calendars write no proof. `db/ots.mjs` holds the calendar and explorer calls (`stampDigest`, `upgradeProof`),
   shared with `scripts/stamp-replays.mjs`.

## Deferred

An answer-key field in the record pane and the page's banner lint (tickets 28 and 30, where the page exists);
pushing to the private `crosssignal-runlogs` repository (an archive step). Nebius's key format is not documented
here: the exact-value check covers it, the JWT shape is a guess.
