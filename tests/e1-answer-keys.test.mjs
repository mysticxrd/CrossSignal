import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { openAnalytics } from '../e1/analytics.mjs';
import { answerKey, keyHash } from '../e1/answer-key.mjs';
import { CAUSE_KINDS, buildCase, counterfactualCheck } from '../e1/case.mjs';
import { DEVELOPMENT, NO_CAUSE_SPANS, caseSpec } from '../e1/development.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { crossingWindows } from '../e1/trigger.mjs';
import { buildWorld, possibleNows } from '../e1/world.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// The committed keys are checked against the draw rule and recomputed from each case, never redrawn: redrawing is
// `node scripts/run-e1-world-report.mjs --check`'s job, and its rejected draws would make this test slow.
const rows = loadDaily();
const baseline = buildWorld({ seed: 'baseline', rows }), nows = possibleNows(baseline);
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const built = new Map();

test('each committed case is its draw, passes the counterfactual check, and its key recomputes byte for byte', () => {
  assert.equal(committed.world_version, baseline.version.id, 'run node scripts/run-e1-world-report.mjs');
  assert.deepEqual(committed.cases.map(c => c.id), DEVELOPMENT.map(e => e.id));
  // Every cause the world can inject has a development case, and so one that crosses the trigger.
  assert.deepEqual(CAUSE_KINDS.filter(kind => !committed.cases.some(c => c.key.cause === kind)), []);
  for (const [i, c] of committed.cases.entries()) {
    assert.deepEqual(c.spec, caseSpec(DEVELOPMENT[i], c.attempt, nows), `${c.id}: the spec is its draw at attempt ${c.attempt}`);
    assert.equal(c.rejected.length, c.attempt);
    const { from, ...spec } = c.spec;
    let world = null;
    const check = counterfactualCheck(spec, { rows, from, build: s => { const w = buildCase(s); world ??= w; return w; } });
    assert.ok(check.pass, `${c.id}: ${check.failures}`);
    const key = answerKey(world, { case_id: c.id, now: check.now });
    assert.deepEqual(key, c.key, `${c.id}: run node scripts/run-e1-world-report.mjs`);
    assert.equal(keyHash(key), c.key_sha256);
    assert.equal(key.world_hash, world.hash);
    built.set(c.id, { world, key });
  }
});

test('changing one affected order changes its key and the key hash', () => {
  const { world, key } = built.get('dev-05');
  const order = world.orders[key.affected_orders[0] - world.version.first_order_id];
  order.total_paise += 100;
  const repriced = answerKey(world, { case_id: 'dev-05', now: key.now });
  assert.equal(repriced.impact_paise, key.impact_paise + 100);
  assert.notEqual(keyHash(repriced), keyHash(key));
  const failedAt = order.failed_at;
  order.failed_at = key.now + 1; // its symptom no longer shows by now
  assert.deepEqual(answerKey(world, { case_id: 'dev-05', now: key.now }).affected_orders, key.affected_orders.slice(1));
  Object.assign(order, { total_paise: order.total_paise - 100, failed_at: failedAt });
  assert.deepEqual(answerKey(world, { case_id: 'dev-05', now: key.now }), key);
});

// Every ref a key's decisive evidence names is a record the backend serves as of now, in the state that makes it
// evidence; a key naming a record no tool can show would make every run thin.
// Ticket 38 (ADR 0011): only #670 has a second right fix, its rollback aimed at the deploy its evidence names; the
// other keys carry no `also_accepted`, so their bytes and hashes stay as they were.
test('a #670 key also accepts rolling back its plugin update, and no other key has a second fix', () => {
  for (const { id, key } of committed.cases) {
    if (key.cause !== 'plugin_670') { assert.equal(Object.hasOwn(key, 'also_accepted'), false, id); continue; }
    const deploys = key.decisive_evidence.flatMap(g => g.any_of).filter(ref => ref.startsWith('deploy:'));
    assert.equal(deploys.length, 1, id);
    assert.deepEqual(key.also_accepted, [{ effects: ['capture_payments', 'mark_orders_paid', 'rollback_deploy'], deploy_ids: [Number(deploys[0].slice(7))] }], id);
    assert.deepEqual(key.effects, ['capture_payments', 'mark_orders_paid', 'update_plugin'], `${id}: the oracle's fix is still the update`);
  }
});

test('every decisive-evidence ref is served by the backend at the frozen "now"', async () => {
  for (const { id } of committed.cases) {
    const { world, key } = built.get(id);
    const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-keys-')), 'r_c.sim.jsonl'), clock: () => key.now });
    const b = sim.backend;
    const pages = async fetch => {
      const all = [];
      for (let skip = 0; ; skip += 100) {
        const { body } = await fetch(skip), items = body.items ?? body;
        all.push(...items);
        if (items.length < 100) return all;
      }
    };
    const deploys = new Set((await pages(skip => b.listDeploys({ per_page: 100, offset: skip }))).map(d => `deploy:${d.id}`));
    const deliveries = new Map((await pages(skip => b.fetchWebhookDeliveries({ count: 100, skip }))).map(d => [d.id, d]));
    for (const ref of key.decisive_evidence.flatMap(g => g.any_of)) {
      const [source, value] = ref.split(':');
      // A payment is evidence held authorized (#670, late authorization) or failed at the bank (the outage).
      if (ref.startsWith('pay_')) assert.equal((await b.fetchPayment(ref)).body.status, key.cause === 'upi_outage' ? 'failed' : 'authorized', `${id} ${ref}`);
      else if (ref.startsWith('evt_')) assert.ok(deliveries.has(ref), `${id} ${ref}`);
      else if (source === 'order') assert.equal((await b.wcGetOrder(Number(value))).body.status, 'pending', `${id} ${ref}`);
      else if (source === 'deploy') assert.ok(deploys.has(ref), `${id} ${ref}`);
      else if (source === 'ga4') {
        const query = { start_date: value, end_date: value };
        const { body } = await b.ga4Daily(query);
        assert.equal(body.length, 1, `${id} ${ref}`);
        if (key.cause === 'traffic_drop') assert.deepEqual(body, openAnalytics(world).daily(query, key.now).body, `${id} ${ref}`);
      }
      else assert.fail(`${id}: unknown ref ${ref}`);
    }
  }
});

test('no-cause cases freeze "now" in their own set of windows (Fix F10)', () => {
  const inside = (t, spans) => spans.filter(s => t >= s.from && t < s.to);
  // Every baseline window lies in exactly one span, so the split covers each window once.
  for (const w of crossingWindows(baseline)) {
    const spans = [...inside(w.opens_at, Object.values(NO_CAUSE_SPANS).flat())];
    assert.equal(spans.length, 1, `window at ${w.opens_at}`);
    assert.ok(w.hours.at(-1) < spans[0].to);
  }
  for (const c of committed.cases.filter(c => c.key.cause === 'none')) {
    assert.equal(inside(c.key.now, NO_CAUSE_SPANS.development).length, 1, c.id);
    assert.equal(inside(c.key.now, NO_CAUSE_SPANS.held_out).length, 0, c.id);
  }
});
