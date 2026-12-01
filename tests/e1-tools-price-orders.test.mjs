import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { answerKey } from '../e1/answer-key.mjs';
import { buildCase } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { EFFECT_TYPES, ORDER_EFFECTS, orderStates } from '../e1/tools/pricing.mjs';
import { MAX_TARGETS } from '../e1/tools/propose.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Expectations come from the world's records and answerKey run on them, never from literals (the PR 56 pattern).
const rows = loadDaily();
const cases = new Map(JSON.parse(readFileSync(keysPath, 'utf8')).cases.map(c => {
  const spec = { ...c.spec, rows };
  delete spec.from; // the draw window, which only the counterfactual check reads
  const world = buildCase(spec);
  return [c.id, { world, key: answerKey(world, { case_id: c.id, now: c.key.now }) }];
}));
function open(id) {
  const { world, key } = cases.get(id);
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-price-')), 'r_p.sim.jsonl'), clock: () => key.now });
  const call = (name, args) => TOOLSET.call(name, args, { backend: sim.backend });
  return { world, key, sim, call,
    price: effects => call('price_orders', { effects }),
    propose: effects => call('propose', { cause: 'other', cause_note: null, summary: 'What the records show.', evidence_ids: [], effects,
      recheck_at: null, side_findings: [], asks: [] }) };
}
const effect = (type, order_ids = [], extra = {}) => ({ type, order_ids, deploy_id: null, template: type === 'notify' ? 'payment_retry' : null, ...extra });
const caseOf = test => [...cases.keys()].find(id => test(cases.get(id).key));
// A rollback reverts the deploy the key's evidence names, as the propose test's oracle does.
const deployOf = key => Number(key.decisive_evidence.flatMap(g => g.any_of).find(ref => ref.startsWith('deploy:'))?.slice('deploy:'.length));

test('price_orders previews each development key at its recoverable rupees', async () => {
  for (const id of cases.keys()) {
    const { key, sim, price } = open(id);
    for (const targets of [key.recoverable_orders, key.affected_orders]) {
      const effects = key.effects.map(type => effect(type, ORDER_EFFECTS.includes(type) ? targets : [],
        type === 'rollback_deploy' ? { deploy_id: deployOf(key) } : {}));
      if (effects.some(e => ORDER_EFFECTS.includes(e.type) && e.order_ids.length === 0)) continue;
      const { result, error } = await price(effects);
      assert.equal(error, undefined, `${id}: ${error?.description}`);
      assert.deepEqual(result, { recoverable: { orders: key.recoverable_orders.length, inr: key.recoverable_paise / 100 },
        targeted_orders: new Set(effects.flatMap(e => e.order_ids)).size }, `${id}: totals only, no per-order split`);
    }
    sim.close();
  }
});

// A small seeded generator, so the sets below are the same on every run.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('price_orders and propose price the same orders the same way, for any set of effects and targets', async () => {
  const rand = mulberry32(11);
  const pick = (list, n) => [...list].sort(() => rand() - 0.5).slice(0, n);
  let compared = 0, priced = 0;
  for (const id of cases.keys()) {
    const { world, key, sim, price, propose } = open(id);
    const deploys = (await sim.backend.listDeploys({ per_page: 100, offset: 0 })).body;
    // Orders of every kind: affected, already paid, and any other that exists as of now.
    const pool = [...new Set([...key.affected_orders, ...world.orders.filter(o => o.created_at <= key.now).map(o => o.woo_id)])];
    for (let round = 0; round < 6; round += 1) {
      const types = EFFECT_TYPES.filter(t => rand() < 0.5 && (t !== 'rollback_deploy' || deploys.length > 0));
      const effects = types.map(type => effect(type, ORDER_EFFECTS.includes(type) ? pick(pool, 1 + Math.floor(rand() * 12)) : [],
        type === 'rollback_deploy' ? { deploy_id: deploys[0].id } : {}));
      const preview = await price(effects), proposal = await propose(effects);
      assert.equal(preview.error ?? proposal.error, undefined, `${id} round ${round}: both price`);
      assert.deepEqual(preview.result.recoverable, proposal.result.recoverable, `${id} round ${round}`);
      assert.equal(preview.result.targeted_orders, proposal.result.targeted_orders);
      compared += 1;
      if (preview.result.recoverable.orders > 0) priced += 1;
    }
    sim.close();
  }
  assert.equal(compared, cases.size * 6);
  assert.ok(priced > 0, 'not vacuous: some sets bring rupees in');
});

test('a preview changes nothing: every order it priced reads the same after it', async () => {
  const { key, sim, price } = open(caseOf(k => k.recoverable_orders.length > 0));
  const before = await orderStates(sim.backend, key.affected_orders);
  const { result } = await price([effect('capture_payments', key.affected_orders), effect('mark_orders_paid', key.affected_orders)]);
  assert.ok(result.recoverable.orders > 0);
  assert.deepEqual(await orderStates(sim.backend, key.affected_orders), before);
  sim.close();
});

test('price_orders refuses what propose refuses in effects, with notes that name price_orders', async () => {
  const { world, key, sim, price } = open(caseOf(k => k.affected_orders.length > 1));
  const [a] = key.affected_orders, later = world.orders.find(o => o.created_at > key.now).woo_id;
  const deploys = (await sim.backend.listDeploys({ per_page: 100, offset: 0 })).body;
  const refusals = [
    [[effect('update_plugin'), effect('update_plugin')], 'effects', /^effects holds update_plugin more than once\. Call price_orders again/],
    [[effect('capture_payments')], 'effects[0].order_ids', /at least one order id for capture_payments\. Call price_orders again/],
    [[effect('capture_payments', [a, a])], 'effects[0].order_ids', /more than once\. Call price_orders again/],
    [[effect('mark_orders_paid', [a, later])], 'effects[0].order_ids', new RegExp(`^No order ${later} exists as of now`)],
    [[effect('capture_payments', Array.from({ length: MAX_TARGETS + 1 }, (_, i) => i + 1))], 'effects[0].order_ids', /at most 200 items/],
    [[effect('rollback_deploy', [], { deploy_id: Math.max(...deploys.map(d => d.id)) + 1 })], 'effects[0].deploy_id', /^No deploy \d+ exists/],
  ];
  for (const [effects, field, pattern] of refusals) {
    const { result, error, note } = await price(effects);
    assert.equal(result, undefined, field);
    assert.equal(error.field, field, note);
    assert.match(note, pattern, field);
  }
  assert.match((await price([])).note, /^Priced as of now/, 'no effects price at nothing');
  sim.close();
});
