# 29b: The manifest carries an OpenTimestamps proof

**Slice of:** 29: Export mask, manifest and timestamp

**What to build:** `npm run e1:export -- <batch> --stamp` sends only the manifest's salted sha256 to the OpenTimestamps calendars (the submission loop moves from `scripts/stamp-replays.mjs` into `db/ots.mjs`) and writes `reports/e1/runlogs-<batch>.json.ots`; `--upgrade` adds the Bitcoin attestation; a manifest edited after stamping is refused.

**Blocked by:** 29a: The export masks every string and refuses a leak

**Status:** ready-for-agent

- [ ] With a stub `fetch`, the proof's digest equals the manifest's sha256; an edited manifest is refused; the `stamp-replays` tests stay green.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
