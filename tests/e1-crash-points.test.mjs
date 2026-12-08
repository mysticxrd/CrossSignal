import assert from 'node:assert/strict';
import test from 'node:test';
import { newTally, runScenario } from './helpers/e1-property.mjs';

// Enumerate both sides of each write on three orders, plus one run without a crash.
const scenario = crash => ({ case: 'dev-08', effects: 0, targets: 3, faults: [], halt: null, crash });
const N = 6;
const options = { cutWorld: true };

test('dev-08 cut to three orders makes six writes', async () => {
  const { result, verification } = await runScenario(scenario(null), undefined, options);
  assert.deepEqual([result.status, result.applied.length], ['applied', N]);
  assert.deepEqual([verification.landed, verification.landed_ops], ['verified', N]);
});

for (let at = 1; at <= N; at += 1) {
  for (const side of ['before', 'after']) {
    test(`killed ${side} write ${at} of ${N}: the resume lands every write once and keeps every invariant`, async () => {
      const tally = newTally();
      const { result, verification } = await runScenario(scenario({ at, side }), tally, options);
      assert.deepEqual([...tally.crashes], [side], 'the crash happened');
      assert.equal(tally.resumes, 1);
      assert.deepEqual([result.status, verification.landed, verification.landed_ops], ['applied', 'verified', N]);
    });
  }
}
