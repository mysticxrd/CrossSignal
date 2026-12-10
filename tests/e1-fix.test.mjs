import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { CAUSE_KINDS, FIXES, buildCase } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { firstLanded } from '../e1/webhook.mjs';
import { WORLD_VERSION, buildWorld, razorpayId } from '../e1/world.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Spec fix F7: a fix stops its cause from the time it lands. Every figure comes from the committed development
// cases, so a world bump that redraws them leaves the test standing.
const rows = loadDaily();
const cases = JSON.parse(readFileSync(keysPath, 'utf8')).cases;
const caseOf = ({ seed, cause, decoy }, fix = null) => buildCase({ seed, cause, decoy, fix, rows });
// The executor names the fix's parameters from the proposal; the update installs a later Razorpay plugin.
const fixFor = (kind, at) => ({ effect: FIXES[kind][0], at, ...(kind === 'plugin_670' ? { version: '4.8.10' } : {}) });
const journal = () => join(mkdtempSync(join(tmpdir(), 'e1-fix-')), 'r_fix.sim.jsonl');

test('a fix leaves each payment from its time as the baseline has it, and each one before as the unfixed case has it', () => {
  const fixable = cases.filter(c => Object.hasOwn(FIXES, c.key.cause));
  assert.deepEqual([...new Set(fixable.map(c => c.key.cause))].sort(), Object.keys(FIXES).sort());
  for (const { id, spec, key } of fixable) {
    const unfixed = caseOf(spec), baseline = buildWorld({ seed: spec.seed, rows }).orders;
    const decoyOrders = new Set(unfixed.injection.decoy?.affected_orders ?? []);
    // At the frozen "now" (the executor's earliest landing) and halfway from the cause's start to it.
    for (const at of [key.now, Math.round((spec.cause.starts_at + key.now) / 2)]) {
      const fixed = caseOf(spec, fixFor(spec.cause.kind, at));
      for (const [i, order] of fixed.orders.entries()) {
        const after = baseline[i].payment.created_at >= at && !decoyOrders.has(order.woo_id);
        assert.deepEqual(order, after ? baseline[i] : unfixed.orders[i], `${id} at ${at}: order ${order.woo_id}`);
      }
      const { fix, cause } = fixed.injection;
      // The cause's list stays as injected; the fix names the orders on it whose payment came from the fix.
      assert.deepEqual(cause.affected_orders, unfixed.injection.cause.affected_orders);
      assert.deepEqual(fix.restored_orders, cause.affected_orders.filter(w => baseline[w - WORLD_VERSION.first_order_id].payment.created_at >= at));
      assert.ok(fix.restored_orders.length > 0, `${id} at ${at}: the cause was still acting`);
      // Messages before the fix are the unfixed case's; a customer the fix reached writes nothing about the cause.
      assert.deepEqual(fixed.messages.filter(m => m.created_at < at), unfixed.messages.filter(m => m.created_at < at), `${id} at ${at}`);
      const ids = new Set(fixed.messages.map(m => m.id));
      assert.ok(fix.restored_orders.every(w => !ids.has(razorpayId(fixed.version.id, fixed.seed, `${cause.kind}|${w}`, 'msg'))), `${id} at ${at}`);
      assert.notEqual(fixed.hash, unfixed.hash, `${id}: the hash covers the fix`);
    }
  }
});

test('the tools show the fix: the webhook delivers again, the plugin is updated, the deploy is rolled back', async () => {
  const byCause = kind => cases.find(c => c.key.cause === kind);
  for (const kind of Object.keys(FIXES)) {
    const { id, spec, key } = byCause(kind), fixed = caseOf(spec, fixFor(kind, key.now));
    const sim = openSimulator({ world: fixed, journal: journal(), clock: () => key.now + 2 * 86400 });
    try {
      const b = sim.backend;
      if (kind === 'webhook_disabled') {
        assert.equal((await b.fetchWebhook()).body.active, true, id);
        // Each payment from the fix is heard at once, as the baseline store that marked its order paid heard it.
        const from = fixed.orders.filter(o => o.payment.created_at >= key.now && o.payment.status !== 'failed');
        assert.ok(from.length > 0 && from.every(o => firstLanded(fixed.version, fixed.injection, o.payment) === o.payment.created_at), id);
      }
      const deploys = (await b.listDeploys({ per_page: 100 })).body.map(d => d.description);
      if (kind === 'plugin_670') assert.ok(deploys.some(d => d.endsWith('to 4.8.10')), `${id}: ${deploys.join('; ')}`);
      if (kind === 'bad_deploy') assert.ok(deploys.includes(`Roll back: ${fixed.injection.cause.deploy}`), id);
    } finally { sim.close(); }
  }
});

test('a fix on a cause it does not stop, on no cause, before the cause or naming no new version is refused', () => {
  const spec = kind => cases.find(c => c.key.cause === kind).spec;
  for (const kind of CAUSE_KINDS) {
    const { cause } = spec(kind), at = cause.starts_at + 3600;
    for (const effect of new Set(Object.values(FIXES).flat())) {
      if (FIXES[kind]?.includes(effect)) continue;
      assert.throws(() => caseOf(spec(kind), { effect, at, version: '4.8.10' }), new RegExp(`${effect} does not stop ${kind}`));
    }
  }
  const plugin = spec('plugin_670');
  for (const version of [undefined, '4.8.8'])
    assert.throws(() => caseOf(plugin, { effect: 'update_plugin', at: plugin.cause.starts_at, version }), /names a version other than/);
  const none = cases.find(c => c.key.cause === 'none' && c.spec.decoy !== null).spec;
  assert.throws(() => caseOf(none, { effect: 'update_plugin', at: none.decoy.starts_at }), /update_plugin has no cause to stop/);
  const deploy = spec('bad_deploy');
  assert.throws(() => caseOf(deploy, { effect: 'rollback_deploy', at: deploy.cause.starts_at - 1 }), /from the cause's start/);
});

test('with no fix every development case is unchanged, world hash and all', () => {
  for (const { id, spec, key } of cases) assert.equal(caseOf(spec).hash, key.world_hash, id);
});
