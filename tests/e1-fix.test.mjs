import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { CAUSE_KINDS, FIXES, buildCase } from '../e1/case.mjs';
import { buildWorld } from '../e1/world.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Spec fix F7: a fix stops its cause from the time it lands. Every figure comes from the committed development
// cases, so a world bump that redraws them leaves the test standing.
const rows = loadDaily();
const cases = JSON.parse(readFileSync(keysPath, 'utf8')).cases;
const caseOf = ({ seed, cause, decoy }, fix = null) => buildCase({ seed, cause, decoy, fix, rows });

test('a fix leaves each payment from its time as the baseline has it, and each one before as the unfixed case has it', () => {
  const fixable = cases.filter(c => Object.hasOwn(FIXES, c.key.cause));
  assert.deepEqual([...new Set(fixable.map(c => c.key.cause))].sort(), Object.keys(FIXES).sort());
  for (const { id, spec, key } of fixable) {
    const unfixed = caseOf(spec), baseline = buildWorld({ seed: spec.seed, rows }).orders;
    const decoyOrders = new Set(unfixed.injection.decoy?.affected_orders ?? []);
    // At the frozen "now" (the executor's earliest landing) and halfway from the cause's start to it.
    for (const at of [key.now, Math.round((spec.cause.starts_at + key.now) / 2)]) {
      const fixed = caseOf(spec, { effect: FIXES[spec.cause.kind], at });
      let restored = 0;
      for (const [i, order] of fixed.orders.entries()) {
        const after = baseline[i].payment.created_at >= at && !decoyOrders.has(order.woo_id);
        assert.deepEqual(order, after ? baseline[i] : unfixed.orders[i], `${id} at ${at}: order ${order.woo_id}`);
        if (after && JSON.stringify(baseline[i]) !== JSON.stringify(unfixed.orders[i])) restored += 1;
      }
      const { fix, cause } = fixed.injection;
      assert.equal(fix.restored_orders.length, restored, `${id} at ${at}`);
      assert.ok(fix.restored_orders.length > 0, `${id} at ${at}: the cause was still acting`);
      // The cause's list keeps only the orders the fix came too late for.
      assert.deepEqual(cause.affected_orders, unfixed.injection.cause.affected_orders.filter(o => !fix.restored_orders.includes(o)));
      assert.notEqual(fixed.hash, unfixed.hash, `${id}: the hash covers the fix`);
    }
  }
});

test('a fix on a cause it does not stop, on no cause, or before the cause is refused', () => {
  const spec = kind => cases.find(c => c.key.cause === kind).spec;
  for (const kind of CAUSE_KINDS) {
    const { cause } = spec(kind), at = cause.starts_at + 3600;
    for (const effect of new Set(Object.values(FIXES))) {
      if (FIXES[kind] === effect) continue;
      assert.throws(() => caseOf(spec(kind), { effect, at }), new RegExp(`${effect} does not stop ${kind}`));
    }
  }
  const none = cases.find(c => c.key.cause === 'none' && c.spec.decoy !== null).spec;
  assert.throws(() => caseOf(none, { effect: 'update_plugin', at: none.decoy.starts_at }), /update_plugin has no cause to stop/);
  const deploy = spec('bad_deploy');
  assert.throws(() => caseOf(deploy, { effect: 'rollback_deploy', at: deploy.cause.starts_at - 1 }), /from the cause's start/);
});

test('with no fix every development case is unchanged, world hash and all', () => {
  for (const { id, spec, key } of cases) assert.equal(caseOf(spec).hash, key.world_hash, id);
});
