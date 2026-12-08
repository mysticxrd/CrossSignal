# 30c: A visitor's browser checks the replay against the stamped manifest

**Slice of:** 30: The `/e1` route

**What to build:** Each replay page embeds its manifest's `masked.sha256` and `head`; an inline script fetches the `.jsonl` beside it, hashes it with SubtleCrypto, walks the chain and shows a check or the first line that fails. The stamp line reads the proof offline: "Bitcoin block N" linked to an explorer, "Bitcoin pending" or "not stamped", with the `sha256sum` and `ots verify` commands.

**Blocked by:** 30b: `npm run e1:site` writes `/e1` from committed files, and lint checks it

**Status:** ready-for-agent

- [ ] The script, run in Node's WebCrypto on the fixture: a check on the file; a failure naming the line when one byte changes, when a line is dropped, and when the file is whole but another run's.
- [ ] The stamp line for a proof with a Bitcoin attestation, a pending one and none.
- [ ] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass; `/walkthrough` before merge.
