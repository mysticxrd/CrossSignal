# 06a: Answer keys for the 12 cases the world builds, and the no-cause window split

**Slice of:** 06: Other causes and the 16 development answer keys

**What to build:** Code writes each answer key from the injection and the frozen "now" (`e1/answer-key.mjs`): affected orders whose symptom shows by then, the expected effects, impact and recoverable rupees, the earliest automatic-refund deadline, the decoy's orders, and decisive evidence as groups of record refs. `e1/development.mjs` lists the development cases (4 no-cause; 2 each of #670, late authorization, webhook disabled and webhook delayed; #664 on one no-cause and one #670 case), draws each case's starts from its id, and rejects and counts draws that fail the counterfactual check. No-cause cases freeze "now" in windows 1 and 4; held-out ones get 2, 3 and 5 (F10). `node scripts/run-e1-world-report.mjs` writes `e1/development-keys.json` with each key's SHA-256, and the world report shows the split and the cases. No world bump.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] Each committed case is its draw, passes the counterfactual check, and its key recomputes byte for byte with its committed hash.
- [x] Changing one affected order changes its key and the key hash.
- [x] Every decisive-evidence ref is served by the backend at the frozen "now", in the state that makes it evidence.
- [x] Every baseline crossing window lies in exactly one span; development no-cause "now"s lie in development spans only.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
