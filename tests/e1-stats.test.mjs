import assert from 'node:assert/strict';
import test from 'node:test';
import { Z95, holm, mcnemarExact, signFlip, wilson } from '../e1/stats.mjs';

// Each statistic against a published or hand-computed answer. These literals are the known answers themselves.
const close = (actual, expected, places, what) =>
  assert.ok(Math.abs(actual - expected) < 0.5 * 10 ** -places, `${what}: ${actual} is not ${expected} to ${places} places`);
// Paired outcomes from discordant counts: `better` cases only A passes, `worse` only B, `same` both pass.
const pairs = ({ better, worse, same = 0 }) => ({
  a: [...Array(better).fill(true), ...Array(worse).fill(false), ...Array(same).fill(true)],
  b: [...Array(better).fill(false), ...Array(worse).fill(true), ...Array(same).fill(true)],
});

test('McNemar: the exact conditional p of Fagerland, Lydersen and Laake (2013), and its one-sided half by hand', () => {
  // BMC Medical Research Methodology 13:91, the airway hyper-responsiveness example: 1 and 7 discordant pairs,
  // exact conditional p = 0.070 (two-sided). By hand: 2 x (1 + 8) / 2^8 = 0.0703125.
  const { a, b } = pairs({ better: 1, worse: 7, same: 13 });
  const two = mcnemarExact(a, b, { sided: 'two' });
  assert.deepEqual([two.better, two.worse, two.discordant], [1, 7, 8]);
  close(two.p, 0.070, 3, 'published');
  assert.equal(two.p, 18 / 256);
  // One-sided, A better in 7 of 8: P(X >= 7) = (8 + 1) / 2^8. Concordant cases change nothing.
  assert.equal(mcnemarExact(b, a).p, 9 / 256);
  assert.equal(mcnemarExact([...b, false, false], [...a, false, false]).p, 9 / 256);
  // A ahead in 1 of 8: P(X >= 1) = 255 / 256. No discordant case at all: p = 1.
  assert.equal(mcnemarExact(a, b).p, 255 / 256);
  assert.equal(mcnemarExact([true, false], [true, false]).p, 1);
});

test('Wilson: the four score intervals in Newcombe (1998), Statistics in Medicine 17:857, worked examples', () => {
  for (const [k, n, lower, upper] of [[81, 263, 0.2553, 0.3662], [15, 148, 0.0624, 0.1605], [0, 20, 0, 0.1611], [1, 29, 0.0061, 0.1718]]) {
    const ci = wilson(k, n);
    close(ci.lower, lower, 4, `${k}/${n} lower`);
    close(ci.upper, upper, 4, `${k}/${n} upper`);
  }
  // By hand at the edges: 0 of n has upper z^2 / (n + z^2); n of n mirrors it.
  close(wilson(0, 20).upper, Z95 ** 2 / (20 + Z95 ** 2), 12, '0/20 upper');
  close(wilson(20, 20).lower, 1 - wilson(0, 20).upper, 12, '20/20 lower');
  assert.throws(() => wilson(3, 2), /not a count/);
});

test('sign-flip: Fisher\'s randomisation test on Darwin\'s Zea mays pairs, 1726 of 2^15 patterns', () => {
  // The Design of Experiments (1935), chapter III: 15 crossed-minus-selfed height differences in eighths of an inch;
  // 863 sign patterns reach the observed sum of 314 on each side.
  const darwin = [49, -67, 8, 16, 6, 23, 28, 41, 14, 29, 56, 24, 75, 60, -48];
  const result = signFlip(darwin);
  assert.deepEqual([result.statistic, result.nonzero, result.method], [314, 15, 'exact']);
  assert.equal(result.p, 1726 / 32768);
  // By hand: five +1s and nothing else is 2 patterns of 32; zeros carry no sign and change nothing.
  assert.equal(signFlip([1, 1, 1, 1, 1]).p, 2 / 32);
  assert.equal(signFlip([0, 1, 0, 1, 1, 1, 1, 0]).p, 2 / 32);
  assert.equal(signFlip([0, 0]).p, 1);
});

test('sign-flip: with only +1 and -1 it is the two-sided McNemar test, enumerated or drawn', () => {
  // 22 nonzero cases, 17 up and 5 down: past 20, the default draws; enumerating all 2^22 gives the exact answer.
  const d = [...Array(17).fill(1), ...Array(5).fill(-1), 0, 0, 0];
  const exact = signFlip(d, { enumerateUpTo: 22 });
  const { a, b } = pairs({ better: 17, worse: 5 });
  assert.equal(exact.method, 'exact');
  close(exact.p, mcnemarExact(a, b, { sided: 'two' }).p, 12, 'enumerated vs McNemar');
  const drawn = signFlip(d);
  assert.deepEqual([drawn.method, drawn.draws], ['drawn', 100_000]);
  assert.ok(Math.abs(drawn.p - exact.p) < 0.005, `drawn ${drawn.p} vs exact ${exact.p}`);
  // A fixed seed gives the same p every time.
  assert.equal(signFlip(d).p, drawn.p);
});

test('Holm: adjusted p-values by hand, in the input order', () => {
  // Sorted 0.005, 0.01, 0.03, 0.04 times 4, 3, 2, 1 gives 0.02, 0.03, 0.06, 0.04; each at least the one before.
  const adjusted = holm([0.01, 0.04, 0.03, 0.005]);
  [0.03, 0.06, 0.06, 0.02].forEach((p, i) => close(adjusted[i], p, 12, `p ${i}`));
  // One comparison is left alone; large ones cap at 1.
  assert.deepEqual(holm([0.04]), [0.04]);
  assert.deepEqual(holm([0.6, 0.7]), [1, 1]);
});
