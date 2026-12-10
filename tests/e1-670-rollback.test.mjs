import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { RAZORPAY_PLUGIN } from '../e1/backend.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { FIXES, buildCase } from '../e1/case.mjs';
import { execute } from '../e1/executor.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { openStore } from '../e1/store.mjs';
import { snapshotWorld, verifyLanded } from '../e1/verifier.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';
import { approvedRun, developmentCase, fresh, onEnd, openSim } from './helpers/e1-exec-case.mjs';

// Ticket 37: rolling back the deploy that installed #670's plugin version stops the cause as updating past it does.
// Every figure comes from the committed development cases.
const rows = loadDaily();
const cases = JSON.parse(readFileSync(keysPath, 'utf8')).cases;
const plugin670 = cases.filter(c => c.key.cause === 'plugin_670');
const caseOf = ({ seed, cause, decoy }, fix = null) => buildCase({ seed, cause, decoy, fix, rows });
const storeOf = world => openStore({ version: world.version, seed: world.seed, orders: world.orders, injection: world.injection });
const razorpay = (world, now) => storeOf(world).systemStatus(now).body.plugins.find(p => p.plugin === RAZORPAY_PLUGIN).version;
const deploysOf = (world, now) => storeOf(world).listDeploys({ per_page: 100 }, now).body;
const journal = () => join(mkdtempSync(join(tmpdir(), 'e1-670-')), 'r_670.sim.jsonl');
// The 4.8.8 deploy, found as the answer key finds it (e1/answer-key.mjs causeDeploy).
const deploy488 = (world, now) => deploysOf(world, now)
  .filter(d => d.at === world.injection.cause.starts_at && d.description.endsWith(` to ${world.injection.cause.plugin_version}`));

test('#670 takes either fix, and every other cause keeps its one', () => {
  assert.deepEqual(FIXES, { plugin_670: ['update_plugin', 'rollback_deploy'], webhook_disabled: ['enable_webhook'], bad_deploy: ['rollback_deploy'] });
  assert.ok(plugin670.length >= 2, 'the development set has #670 cases');
});

for (const { id, spec, key } of plugin670) {
  test(`${id}: a rollback of the 4.8.8 deploy restores exactly the orders update_plugin restores, from the same time`, () => {
    const unfixed = caseOf(spec), [target] = deploy488(unfixed, key.now), installed = unfixed.injection.cause.plugin_version;
    assert.ok(target, `${id} has the 4.8.8 deploy`);
    const before = razorpay(unfixed, spec.cause.starts_at - 1);
    assert.ok(typeof before === 'string' && before !== installed, `${id}: ${before} before ${installed}`);
    for (const at of [key.now, Math.round((spec.cause.starts_at + key.now) / 2)]) {
      const updated = caseOf(spec, { effect: 'update_plugin', at, version: '4.8.10' });
      const rolled = caseOf(spec, { effect: 'rollback_deploy', at });
      assert.deepEqual(rolled.injection.fix, { effect: 'rollback_deploy', at, restored_orders: updated.injection.fix.restored_orders }, `${id} at ${at}`);
      assert.ok(rolled.injection.fix.restored_orders.length > 0, `${id} at ${at}: the cause was still acting`);
      assert.deepEqual(rolled.orders, updated.orders, `${id} at ${at}: the orders`);
      assert.deepEqual(rolled.messages, updated.messages, `${id} at ${at}: the messages`);
      // The plugin is 4.8.8 until the rollback lands, then the version before it again.
      assert.equal(razorpay(rolled, at - 1), installed);
      assert.equal(razorpay(rolled, at), before, `${id} at ${at}: the version before 4.8.8`);
      // The log grows by the rollback alone, named after the deploy it undoes; no "Update" deploy logs it twice.
      const was = deploysOf(unfixed, key.now + 7 * 86400).map(d => d.description);
      const now = deploysOf(rolled, key.now + 7 * 86400).map(d => d.description);
      assert.deepEqual(now.filter(d => !was.includes(d)), [`Roll back: ${target.description}`], `${id} at ${at}`);
      assert.equal(now.length, was.length + 1);
      assert.deepEqual(deploy488(rolled, at).map(d => d.description), [target.description], 'the answer key still finds the 4.8.8 deploy');
    }
  });

  test(`${id}: the simulator accepts that rollback once, and refuses another deploy's as not_modelled`, async () => {
    const world = caseOf(spec), [target] = deploy488(world, key.now);
    const other = deploysOf(world, key.now).filter(d => d.id !== target.id).at(-1);
    const sim = openSimulator({ world, journal: journal(), clock: () => key.now, rebuild: fix => caseOf(spec, fix) });
    try {
      const b = sim.backend;
      assert.equal((await b.rollbackDeploy(other.id)).error.code, 'not_modelled', `${id}: deploy ${other.description}`);
      assert.equal((await b.rollbackDeploy(target.id)).ok, true);
      const plugins = (await b.wcSystemStatus()).body.plugins;
      assert.equal(plugins.find(p => p.plugin === RAZORPAY_PLUGIN).version, razorpay(world, spec.cause.starts_at - 1));
      assert.equal((await b.listDeploys({ per_page: 100 })).body.at(-1).description, `Roll back: ${target.description}`);
      assert.equal((await b.rollbackDeploy(target.id)).error.description, 'That deploy is already rolled back');
      // The world holds one fix: once rolled back, the update has no world to show it in.
      assert.equal((await b.wcUpdatePlugin(RAZORPAY_PLUGIN)).error.code, 'not_modelled');
      assert.equal((await b.rollbackDeploy(other.id)).error.code, 'not_modelled');
    } finally { sim.close(); }
  });
}

test('a rollback in the same second as the 4.8.8 deploy is still logged after it', () => {
  const { spec, key } = plugin670[0], at = spec.cause.starts_at;
  const rolled = caseOf(spec, { effect: 'rollback_deploy', at }), [target] = deploy488(rolled, key.now);
  const log = deploysOf(rolled, at).map(d => d.description);
  assert.deepEqual(log.slice(-2), [target.description, `Roll back: ${target.description}`]);
});

test('on a #670 case already updated, a rollback of the 4.8.8 deploy is not_modelled', async () => {
  const { spec, key } = plugin670[0], world = caseOf(spec), [target] = deploy488(world, key.now);
  const sim = openSimulator({ world, journal: journal(), clock: () => key.now, rebuild: fix => caseOf(spec, fix) });
  try {
    assert.equal((await sim.backend.wcUpdatePlugin(RAZORPAY_PLUGIN)).ok, true);
    assert.equal((await sim.backend.rollbackDeploy(target.id)).error.code, 'not_modelled');
  } finally { sim.close(); }
});

test('a #670 proposal that captures, marks paid and rolls back the 4.8.8 deploy applies and verifies', async t => {
  const c = developmentCase(plugin670[0].id), [target] = deploy488(c.world, c.key.now);
  const proposal = { ...c.money, effects: [...c.money.effects, { type: 'rollback_deploy', order_ids: [], deploy_id: target.id, template: null }] };
  const dir = fresh(t), sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const { log, events } = await approvedRun(dir, { c, proposal, sim });
  onEnd(t, () => log.close('proposed'));
  const before = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  const outcomes = events().filter(e => e.type === 'op_outcome');
  assert.ok(outcomes.length > 0 && outcomes.every(e => e.outcome === 'landed'), JSON.stringify(outcomes.filter(e => e.outcome !== 'landed')));
  assert.equal(events().find(e => e.type === 'op_intent').op, 'rollback_deploy', 'the config write comes first');
  const verification = await verifyLanded({ events: events(), before, backend: sim.backend, oracle: sim.stateOracle });
  assert.deepEqual(verification.mismatch, []);
  assert.equal(verification.landed, 'verified');
  // A rollback that logs but leaves 4.8.8 installed does not verify.
  const stuck = { ...sim.backend, wcSystemStatus: async () => {
    const reply = await sim.backend.wcSystemStatus();
    return { ...reply, body: { ...reply.body, plugins: reply.body.plugins.map(p => (p.plugin === RAZORPAY_PLUGIN ? { ...p, version: '4.8.8' } : p)) } };
  } };
  const unmoved = await verifyLanded({ events: events(), before, backend: stuck });
  assert.ok(unmoved.mismatch.some(m => m.op === 'rollback_deploy' && m.reason === 'version_unchanged'), JSON.stringify(unmoved.mismatch));
});
