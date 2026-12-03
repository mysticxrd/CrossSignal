// The statistics the proof bars use (spec section 8; 02-evals decision 7; 10-harness-ladder decision 15), in plain
// JS with no dependency. Each is exact where the case counts allow it: the win's McNemar test and Wilson bound, and
// the ladder's sign-flip test and Holm correction. Decision code: no wall clock, no Math.random.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { seededRandom } from './world.mjs';

// The two-sided 95% normal quantile, to full double precision.
export const Z95 = 1.959963984540054;

// P(X >= k) and P(X <= k) for X ~ Binomial(n, 1/2), from one row of Pascal's triangle. Every entry is exact in
// doubles while n <= 56; past that the tails are close but rounded, so the test refuses them (the reveal has 28 cases).
function halfBinomialTails(n, k) {
  requireThat(n <= 56, `mcnemarExact: ${n} discordant cases is past the exact range`);
  let row = [1];
  for (let i = 0; i < n; i++) row = [1, ...row.slice(1).map((v, j) => v + row[j]), 1];
  const total = 2 ** n;
  const sum = (from, to) => row.slice(from, to + 1).reduce((a, b) => a + b, 0) / total;
  return { upper: sum(k, n), lower: sum(0, k) };
}

// Exact McNemar test on paired pass/fail per case. `better` counts the cases A passes and B fails, `worse` the
// reverse; only these discordant cases carry information. One-sided (the default) asks whether A beats B:
// P(X >= better) with X ~ Binomial(better + worse, 1/2). Two-sided doubles the smaller tail, capped at 1.
export function mcnemarExact(a, b, { sided = 'one' } = {}) {
  requireThat(a.length === b.length && a.length > 0, 'mcnemarExact: two equal, non-empty lists of cases');
  requireThat(sided === 'one' || sided === 'two', `mcnemarExact: sided is 'one' or 'two', not ${sided}`);
  const better = a.filter((pass, i) => pass && !b[i]).length;
  const worse = a.filter((pass, i) => !pass && b[i]).length;
  const n = better + worse;
  const { upper, lower } = halfBinomialTails(n, better);
  const p = sided === 'one' ? upper : Math.min(1, 2 * Math.min(upper, lower));
  return { better, worse, discordant: n, p };
}

// The Wilson score interval for `k` passes in `n` cases (default 95%), clipped to [0, 1].
export function wilson(k, n, z = Z95) {
  requireThat(Number.isInteger(n) && n > 0 && Number.isInteger(k) && k >= 0 && k <= n, `wilson: ${k} of ${n} is not a count`);
  const p = k / n, z2 = z * z, centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z / (1 + z2 / n)) * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n));
  return { lower: Math.max(0, centre - half), upper: Math.min(1, centre + half) };
}

// Two-sided paired sign-flip (randomisation) test on per-case differences `d`. Under no difference each case's sign
// is a coin flip, so p is the share of sign patterns whose |sum| reaches the observed |sum|. Zero differences carry
// no sign and are dropped. With at most `enumerateUpTo` nonzero cases every pattern is counted; above that, `draws`
// patterns are drawn from a fixed seed and p = (hits + 1) / (draws + 1), so a drawn p is never 0.
export function signFlip(d, { enumerateUpTo = 20, draws = 100_000, seed = 'e1-sign-flip' } = {}) {
  requireThat(d.every(Number.isFinite), 'signFlip: every difference is a finite number');
  requireThat(Number.isInteger(enumerateUpTo) && enumerateUpTo <= 30, 'signFlip: enumerateUpTo is at most 30 (a 32-bit mask)');
  const nonzero = d.filter(x => x !== 0).map(Math.abs);
  const observed = d.reduce((a, b) => a + b, 0);
  const m = nonzero.length;
  if (m === 0) return { statistic: observed, nonzero: 0, method: 'exact', p: 1 };
  // Sums of whole numbers are exact; the margin covers rounding when the differences are means.
  const reaches = sum => Math.abs(sum) >= Math.abs(observed) - 1e-9;
  if (m <= enumerateUpTo) {
    let hits = 0;
    for (let mask = 0; mask < 2 ** m; mask++) {
      let sum = 0;
      for (let i = 0; i < m; i++) sum += mask & (1 << i) ? -nonzero[i] : nonzero[i];
      if (reaches(sum)) hits++;
    }
    return { statistic: observed, nonzero: m, method: 'exact', p: hits / 2 ** m };
  }
  const rng = seededRandom(seed);
  let hits = 0;
  for (let draw = 0; draw < draws; draw++) {
    let sum = 0;
    for (const x of nonzero) sum += rng() < 0.5 ? -x : x;
    if (reaches(sum)) hits++;
  }
  return { statistic: observed, nonzero: m, method: 'drawn', draws, seed, p: (hits + 1) / (draws + 1) };
}

// Holm's step-down correction: adjusted p-values in the input order. A comparison is significant at level alpha
// when its adjusted p is below alpha; this controls the chance of any false finding across the family.
export function holm(ps) {
  requireThat(ps.length > 0 && ps.every(p => p >= 0 && p <= 1), 'holm: a non-empty list of p-values');
  const m = ps.length, order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]);
  const adjusted = new Array(m);
  let running = 0;
  order.forEach(([p, i], rank) => { running = Math.max(running, Math.min(1, (m - rank) * p)); adjusted[i] = running; });
  return adjusted;
}
