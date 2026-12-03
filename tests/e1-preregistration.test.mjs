import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEVELOPMENT } from '../e1/development.mjs';
import { Z95, signFlip, wilson } from '../e1/stats.mjs';
import { ALPHA } from '../e1/win.mjs';

// The pre-registration file (ticket 26c) and its committed hash. The hash pins every bar, threshold and limit, so
// changing one is a visible commit; and the code that applies the bars must agree with the file, so the file can't
// say one thing while the statistics do another.
const text = readFileSync(new URL('../e1/preregistration.json', import.meta.url), 'utf8');
const committed = readFileSync(new URL('../e1/preregistration.sha256', import.meta.url), 'utf8');
const prereg = JSON.parse(text);
const sha256 = s => createHash('sha256').update(s).digest('hex');
const write = value => JSON.stringify(value, null, 2) + '\n';

test('the committed hash is the file\'s SHA-256', () => {
  assert.match(committed, /^[0-9a-f]{64} {2}e1\/preregistration\.json\n$/);
  assert.equal(committed.slice(0, 64), sha256(text), 'e1/preregistration.json changed: recommit its hash in e1/preregistration.sha256');
});

test('the file is in its written form, so the hash moves only when a value does', () => {
  assert.equal(write(prereg), text);
});

test('changing the thin threshold or the concurrency limit changes the hash', () => {
  const thin = structuredClone(prereg), limit = structuredClone(prereg);
  thin.thin.label_when_share_above += 0.05;
  limit.batch.concurrency_limit += 1;
  for (const changed of [thin, limit]) assert.notEqual(sha256(write(changed)), sha256(text));
});

test('the statistics apply the registered settings', () => {
  assert.equal(ALPHA, prereg.win.alpha);
  assert.equal(Z95, prereg.win.wilson_z);
  assert.deepEqual(wilson(3, 7), wilson(3, 7, prereg.win.wilson_z));
  // The sign-flip test enumerates up to the registered count, then draws the registered number with the registered seed.
  const ladder = prereg.ladder, ones = n => Array.from({ length: n }, (_, i) => (i % 3 ? 1 : -1));
  assert.equal(signFlip(ones(ladder.enumerate_up_to)).method, 'exact');
  const drawn = ones(ladder.enumerate_up_to + 1);
  assert.equal(signFlip(drawn).method, 'drawn');
  assert.equal(signFlip(drawn).p, signFlip(drawn, { draws: ladder.draws, seed: ladder.seed }).p);
});

test('the gate batch is every development case at the registered runs per case', () => {
  assert.equal(prereg.gate_batch.runs, DEVELOPMENT.length * prereg.batch.runs_per_case);
  assert.ok(prereg.gate_batch.expected_usd <= prereg.gate_batch.planning_usd);
  assert.ok(Number.isInteger(prereg.batch.concurrency_limit) && prereg.batch.concurrency_limit >= 1);
});
