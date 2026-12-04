import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { FLOORS } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// The three constant floors (02-evals decision 7) on the 16 development cases: each proposes at once, and passes
// exactly the cases whose key its constant answer fits, as the committed keys say.
const rows = loadDaily();
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'e1-floors-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const specs = new Map(committed.cases.map(c => {
  const spec = { ...c.spec, rows };
  delete spec.from;
  return [c.id, spec];
}));
const worlds = new Map([...specs].map(([id, spec]) => [id, buildCase(spec)]));
// Which keys each floor's constant answer fits: no cause and no effect; the wait; and none for #670, since a floor
// reads no order, names none to recover, and every #670 key has some.
const FITS = {
  no_cause: key => key.cause === 'none',
  always_wait: key => key.cause === 'webhook_delayed',
  always_670: () => false,
};

test('every #670 development key has orders to recover, so the #670 floor fits none', () => {
  const keys = committed.cases.map(c => c.key).filter(k => k.cause === 'plugin_670');
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(k.recoverable_orders.length > 0, k.case_id);
});

for (const [name, policy] of Object.entries(FLOORS)) {
  test(`the ${name} floor reads no record and passes exactly the cases its answer fits`, async () => {
    for (const c of committed.cases) {
      const r = await codeRun({ name, policy, id: c.id, world: worlds.get(c.id), key: c.key, rebuild: fix => buildCase({ ...specs.get(c.id), fix }), dir });
      const events = verifyChain(readFileSync(r.path, 'utf8')).events;
      assert.deepEqual(events.filter(e => e.type === 'call_intent').map(e => e.tool), ['propose'], `${name} ${c.id}`);
      assert.equal(r.verdict.pass, FITS[name](c.key), `${name} ${c.id}: ${r.verdict.reasons.join(', ')}`);
    }
  });
}
