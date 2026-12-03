# 26a: The four tests with known answers

**Slice of:** 26: Statistics and the pre-registration file

**What to build:** `e1/stats.mjs`, in plain JS with no dependency: the exact McNemar test on paired pass/fail per case (one-sided by default, as the win needs; two-sided for the published example), the Wilson score interval, the two-sided paired sign-flip test (every sign pattern counted when at most 20 cases differ, otherwise 100,000 draws from a fixed seed) and Holm's step-down correction. Each is tested against a published or hand-computed answer.

Overrulable choices: `raw-mc` (a drawn sign-flip p is (hits + 1) / (draws + 1), so it is never 0; the alternative is hits / draws), `pascal` (binomial tails come from one row of Pascal's triangle in doubles, exact for any case count this project has; the alternative is BigInt).

**Blocked by:** 12: Grader v1 with oracle, self-test and thin passes; 13: The checklist baseline and the floors

**Status:** done

- [x] McNemar: Fagerland, Lydersen and Laake (2013), exact conditional p = 0.070 on 1 and 7 discordant pairs; the one-sided half by hand.
- [x] Wilson: the four intervals in Newcombe (1998) to 4 places.
- [x] Sign-flip: Fisher's 1726 of 2^15 on Darwin's Zea mays pairs; drawn and enumerated agree, and with only ±1 it equals two-sided McNemar.
- [x] Holm: adjusted p-values by hand, in the input order.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
