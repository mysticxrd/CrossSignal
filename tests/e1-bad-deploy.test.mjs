import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { WORLD_VERSION, customerFor, razorpayId, storeTime } from '../e1/world.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// The development bad-deploy case, as committed; tests/e1-answer-keys.test.mjs proves it is its draw, passes the
// counterfactual check and recomputes its key, so this file reads what the deploy did. Every figure comes from the
// records, so a world bump that redraws the case (or its segment) leaves the test standing.
const rows = loadDaily();
const cases = JSON.parse(readFileSync(keysPath, 'utf8')).cases.filter(c => c.key.cause === 'bad_deploy');
const segments = WORLD_VERSION.causes.bad_deploy.segments;
const caseOf = ({ seed, cause, decoy }, over = {}) => buildCase({ seed, cause, decoy, rows, ...over });
const inSegment = (o, segment) => Object.entries(segment).every(([field, value]) => (field === 'method' ? o.payment.method : o[field]) === value);

test('the deploy breaks each payment step in its segment from its start, and leaves every other order, and a baseline failure, as it was', () => {
  assert.equal(cases.length, 1);
  for (const { id, spec } of cases) {
    const kase = caseOf(spec), plain = caseOf(spec, { cause: null });
    const { starts_at, deploy, segment, affected_orders } = kase.injection.cause;
    assert.ok(segments.some(({ deploy: d, ...s }) => d === deploy && JSON.stringify(s) === JSON.stringify(segment)), id);
    const hit = new Set(affected_orders);
    for (const [i, o] of kase.orders.entries()) {
      const before = plain.orders[i];
      const brokeBy = before.payment.created_at >= starts_at && before.payment.status !== 'failed' && inSegment(before, segment);
      assert.equal(hit.has(o.woo_id), brokeBy, `${id}: ${o.woo_id}`);
      if (!hit.has(o.woo_id)) { assert.deepEqual(o, before, `${id}: order ${o.woo_id} is as it was`); continue; }
      // Placed, with its Razorpay order, and never paid: no payment was ever created.
      assert.deepEqual([o.status, o.paid_at, o.failed_at, o.notes], ['pending', undefined, undefined, []], `${id}: ${o.woo_id}`);
      assert.deepEqual(o.payment, { id: before.payment.id, order_id: before.payment.order_id, method: before.payment.method, amount_paise: before.payment.amount_paise });
    }
    assert.ok(affected_orders.length > 0, id);
  }
});

test('the backend shows the deploy in its log and a broken order with no payment, while GA4 checkouts hold', async () => {
  const { id, spec, key } = cases[0];
  const kase = caseOf(spec), plain = caseOf(spec, { cause: null }), cause = kase.injection.cause;
  const journal = name => join(mkdtempSync(join(tmpdir(), 'e1-deploy-')), `${name}.sim.jsonl`);
  const sim = openSimulator({ world: kase, journal: journal('r_dep'), clock: () => key.now });
  const was = openSimulator({ world: plain, journal: journal('r_base'), clock: () => key.now });
  try {
    const b = sim.backend;
    // The deploy is in the log at its start, its id in time order among the baseline's.
    const deploys = (await b.listDeploys({ per_page: 100 })).body, shown = deploys.find(d => d.description === cause.deploy);
    assert.equal(shown.at, cause.starts_at, id);
    assert.deepEqual(deploys.map(d => d.id), [...deploys].sort((x, y) => x.at - y.at).map(d => d.id), id);
    assert.deepEqual(key.decisive_evidence[0].any_of, [`deploy:${shown.id}`], id);
    // A broken order is Pending payment; Razorpay has its order and no payment for it.
    const order = kase.orders[key.affected_orders[0] - WORLD_VERSION.first_order_id];
    assert.equal((await b.wcGetOrder(order.woo_id)).body.status, 'pending');
    assert.equal((await b.fetchPayment(order.payment.id)).ok, false);
    assert.deepEqual((await b.fetchOrderPayments(order.payment.order_id)).body.items, []);
    // The day of the dip: as many sessions began checkout as the baseline's, and fewer bought.
    const today = storeTime(key.now - 1).slice(0, 10), q = { start_date: today, end_date: today };
    const [cut, base] = [(await b.ga4Daily(q)).body[0], (await was.backend.ga4Daily(q)).body[0]];
    assert.equal(cut.checkouts, base.checkouts, id);
    assert.ok(cut.purchases < base.purchases, `${id}: ${cut.purchases} of ${base.purchases}`);
    // Nothing was paid, so the right proposal only rolls the deploy back.
    assert.deepEqual([key.effects, key.recoverable_paise, key.deadline], [['rollback_deploy'], 0, null]);
  } finally { sim.close(); was.close(); }
});

test('a broken order\'s customer writes only after placing it, and writes no message that needs a payment', () => {
  let written = 0;
  for (const { spec } of cases) {
    const kase = caseOf(spec), byId = new Map(kase.messages.map(m => [m.id, m])), broken = new Set(kase.injection.cause.affected_orders);
    for (const wooId of broken) {
      const message = byId.get(razorpayId(kase.version.id, kase.seed, `bad_deploy|${wooId}`, 'msg'));
      if (!message) continue;
      assert.ok(message.created_at > kase.orders[wooId - WORLD_VERSION.first_order_id].created_at, `${wooId}`);
      written += 1;
    }
    // Background messages come from customers who paid, so none from a broken order's customer.
    const own = new Set([...broken].map(wooId => razorpayId(kase.version.id, kase.seed, `bad_deploy|${wooId}`, 'msg')));
    const emails = new Set([...broken].map(wooId => customerFor(kase.version, kase.seed, wooId - WORLD_VERSION.first_order_id).email));
    assert.ok(kase.messages.every(m => own.has(m.id) || !emails.has(m.email)), 'background');
  }
  assert.ok(written > 0, 'some affected customers write');
});
