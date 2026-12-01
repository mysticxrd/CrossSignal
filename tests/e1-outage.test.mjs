import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { WORLD_VERSION, razorpayId } from '../e1/world.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// The two development outage cases, as committed; tests/e1-answer-keys.test.mjs proves each is its draw, passes the
// counterfactual check and recomputes its key, so this file reads what the outage did.
const rows = loadDaily();
const cases = JSON.parse(readFileSync(keysPath, 'utf8')).cases.filter(c => c.key.cause === 'upi_outage');
const c = WORLD_VERSION.causes.upi_outage;
// A committed spec carries `from`, the trigger's start, which buildCase does not take.
const caseOf = ({ seed, cause, decoy }, over = {}) => buildCase({ seed, cause, decoy, rows, ...over });

test('the outage fails UPI payments with the bank error in its span, and leaves every other payment as it was', () => {
  assert.equal(cases.length, 2);
  for (const { id, spec } of cases) {
    const kase = caseOf(spec), plain = caseOf(spec, { cause: null });
    const { starts_at, ends_at, affected_orders } = kase.injection.cause;
    assert.ok(ends_at - starts_at >= c.span_s[0] && ends_at - starts_at <= c.span_s[1], id);
    const hit = new Set(affected_orders), inSpan = o => o.payment.created_at >= starts_at && o.payment.created_at < ends_at;
    for (const [i, o] of kase.orders.entries()) {
      const before = plain.orders[i];
      if (!hit.has(o.woo_id)) { assert.deepEqual(o, before, `${id}: order ${o.woo_id} is as it was`); continue; }
      // Only a UPI payment in the span that had not failed anyway, now failed at the bank and never paid.
      assert.ok(inSpan(o) && o.payment.method === c.method && before.payment.status === 'captured', `${id}: ${o.woo_id}`);
      assert.deepEqual([o.status, o.paid_at, o.payment.status, o.payment.captured_at, o.payment.error], ['failed', undefined, 'failed', undefined, c.error]);
    }
    // Most UPI payments in the span fail: fail_pct of them, give or take a small span's spread.
    const upi = plain.orders.filter(o => inSpan(o) && o.payment.method === c.method && o.payment.status === 'captured');
    assert.ok(affected_orders.length / upi.length > 0.6, `${id}: ${affected_orders.length} of ${upi.length} UPI payments fail`);
  }
});

test('the backend shows an outage order as the checkout left it: failed at the bank, no webhook, nothing held', async () => {
  const { id, spec, key } = cases[0];
  const kase = caseOf(spec);
  const sim = openSimulator({ world: kase, journal: join(mkdtempSync(join(tmpdir(), 'e1-outage-')), 'r_out.sim.jsonl'), clock: () => key.now });
  try {
    const order = kase.orders[key.affected_orders[0] - WORLD_VERSION.first_order_id], b = sim.backend;
    const payment = (await b.fetchPayment(order.payment.id)).body;
    assert.deepEqual([payment.status, payment.error_source, payment.error_reason, payment.refunds], ['failed', 'bank', 'bank_technical_error', undefined]);
    assert.equal((await b.wcGetOrder(order.woo_id)).body.status, 'failed');
    // After the note the order gets when it is placed, the checkout callback's two.
    const notes = (await b.wcOrderNotes(order.woo_id)).body.map(n => n.note);
    assert.deepEqual(notes.slice(-2), [`Transaction Failed: ${c.error.description}<br/>`, 'Order status changed from Pending payment to Failed.']);
    const log = [];
    for (let skip = 0; ; skip += 100) {
      const { items } = (await b.fetchWebhookDeliveries({ from: order.created_at, to: key.now, count: 100, skip })).body;
      log.push(...items);
      if (items.length < 100) break;
    }
    assert.ok(log.length > 0 && log.every(d => d.entity_id !== order.payment.id && d.entity_id !== order.payment.order_id), `${id}: no event for a failed payment`);
    // The right proposal tells customers: nothing was paid or held, so nothing is recoverable and no refund clock runs.
    assert.deepEqual([key.effects, key.recoverable_paise, key.deadline], [['notify'], 0, null]);
  } finally { sim.close(); }
});

test('an outage customer writes only after the checkout said the payment failed', () => {
  let written = 0;
  for (const { spec } of cases) {
    const kase = caseOf(spec), byId = new Map(kase.messages.map(m => [m.id, m]));
    for (const wooId of kase.injection.cause.affected_orders) {
      const message = byId.get(razorpayId(kase.version.id, kase.seed, `upi_outage|${wooId}`, 'msg'));
      if (!message) continue;
      assert.ok(message.created_at > kase.orders[wooId - WORLD_VERSION.first_order_id].failed_at, `${wooId}`);
      written += 1;
    }
  }
  assert.ok(written > 0, 'some affected customers write');
});
