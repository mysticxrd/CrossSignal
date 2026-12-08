import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import fc from 'fast-check';
import { FAULTS, HALTS, newTally, runScenario, scenarioArb } from './helpers/e1-property.mjs';

const SEEDS = JSON.parse(readFileSync(new URL('./fixtures/e1-property-seeds.json', import.meta.url), 'utf8'));
const tally = newTally();
const property = fc.asyncProperty(scenarioArb, async scenario => { await runScenario(scenario, tally); });

for (const { seed, path, numRuns } of SEEDS.seeds) {
  test(`seed ${seed}, path ${path ?? '0'}: ${numRuns} generated ${numRuns === 1 ? 'execution keeps' : 'executions keep'} every invariant`, async () => {
    await fc.assert(property, { seed, path, numRuns, includeErrorInReport: true });
  });
}

for (const { seed, path, invariant } of SEEDS.failures) {
  test(`explored failure ${seed}:${path} (${invariant}) now keeps every invariant`, async () => {
    const [scenario] = fc.sample(scenarioArb, { seed, path, numRuns: 1 });
    assert.ok(scenario, `no counterexample found at seed ${seed}, path ${path}`);
    await runScenario(scenario);
  });
}

test('the seed list reached every fault, halt, crash side, end status and stamp', () => {
  assert.deepEqual([...tally.faults].sort(), [...FAULTS].sort());
  assert.deepEqual([...tally.halts].sort(), [...HALTS].sort());
  assert.deepEqual([...tally.crashes].sort(), ['after', 'before']);
  assert.deepEqual([...tally.statuses].sort(), ['applied', 'partially_applied', 'refused', 'stopped']);
  assert.deepEqual([...tally.stamps].sort(), ['mismatch', 'not_run', 'split_by_stop', 'verified']);
  assert.ok(tally.resumes > 0, 'some execution was resumed');
});
