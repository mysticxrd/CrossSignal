# 29a: The export masks every string and refuses a leak

**Slice of:** 29: Export mask, manifest and timestamp

**What to build:** `e1/export.mjs` and `npm run e1:export -- <batch>`: read a batch's run logs, mask every email and phone shape in every string, re-chain the copy with `masked { mask_version, original_head, original_sha256 }` in its header, refuse the whole batch on a surviving email, phone, key, path or username shape or a known original value, and write the masked copies and a manifest with no date (`.scratch/e1-design/29-export-design.md`).

**Blocked by:** 24: Stub-model replay and `replay --check`

**Status:** done

- [x] A planted email, phone or key in each position (result text, reasoning, content, tool arguments, an event field, an object key, a number, a file name) refuses the export and writes nothing; the unmasked fixture is refused and the masked one passes.
- [x] The fixture's 17 emails and 17 phones are masked with 0 left, keys and numbers unchanged; exporting twice gives the same bytes as the committed `tests/fixtures/e1-runlogs/v1/export-manifest.json`; the masked chain verifies and names the original head.
- [x] `npm test`, `npm run lint`, `npm run typecheck` and `npm run verify:e1` pass.
