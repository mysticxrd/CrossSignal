import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase, counterfactualCheck } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { storeRevenue } from '../e1/trigger.mjs';
import { createToolset } from '../e1/tools/core.mjs';
import { GA4_TOOLS } from '../e1/tools/ga4.mjs';
import { scanForLeaks } from '../e1/tools/leaks.mjs';
import { RAZORPAY_TOOLS } from '../e1/tools/razorpay.mjs';
import { WOOCOMMERCE_TOOLS } from '../e1/tools/woocommerce.mjs';
import { MESSAGE_BANK } from '../e1/message-bank.mjs';
import { buildWorld, customerFor, fromStoreTime, razorpayId, storeTime, worldHash } from '../e1/world.mjs';

// Ticket 05b. Every figure is read from the case, never pinned: the draws move with each world version.
const HOUR = 3600, DAY = 86400;
const rows = loadDaily();
const START = Date.parse('2026-11-18T10:00:00+05:30') / 1000;
const spec = { seed: 'case-late-auth', cause: { kind: 'late_authorization', starts_at: START } };
const kase = buildCase({ ...spec, rows });
const baseline = buildWorld({ seed: spec.seed, rows });
const NOW = counterfactualCheck(spec, { rows }).now;
const toolset = createToolset([...RAZORPAY_TOOLS, ...WOOCOMMERCE_TOOLS, ...GA4_TOOLS]);
const docs = JSON.parse(readFileSync(new URL('./fixtures/razorpay-docs.json', import.meta.url), 'utf8'));
const PLUGIN_670_NOTES = /Please check Razorpay Dashboard|The payment has failed/;
const seen = []; // every envelope a test is shown, for the leak check at the end

function open(now, w = kase) {
  const clock = { now };
  const sim = openSimulator({ world: w, journal: join(mkdtempSync(join(tmpdir(), 'e1-late-')), 'r_late.sim.jsonl'), clock: () => clock.now });
  const call = async (name, args) => {
    const envelope = await toolset.call(name, args, { backend: sim.backend });
    seen.push({ envelope, now: clock.now });
    return envelope;
  };
  return { sim, clock, call };
}
// The cause's orders whose whole story, failure and late authorization, has happened by "now".
const lateBy = (w, now) => w.orders.filter(o => w.injection.cause.affected_orders.includes(o.woo_id) && o.payment.authorized_at < now);
const deliveriesFor = async (sim, p, to) => (await sim.backend.fetchWebhookDeliveries({ from: p.created_at, to, count: 100 })).body.items
  .filter(d => d.entity_id === p.id || d.entity_id === p.order_id);

test('late-authorization case: no cause, no dip; the trigger freezes "now" within a day of the cause starting', () => {
  const result = counterfactualCheck(spec, { rows });
  assert.deepEqual(result.failures, []);
  assert.equal(result.pass, true);
  assert.ok(result.now > START && result.now <= START + DAY, String(result.now));
  assert.equal(result.with_both.crosses, true);
  assert.equal(result.without_cause.crosses, false);
  assert.equal(result.without_cause.comparison_paise, result.with_both.comparison_paise);
  assert.ok(result.without_cause.dip_paise > result.with_both.dip_paise);
  // It holds on other seeds too, not only on this one's draw.
  for (const seed of ['sweep-1', 'sweep-2', 'sweep-3']) assert.equal(counterfactualCheck({ ...spec, seed }, { rows }).pass, true, seed);
});

test('the injection: a share of payments, UPI most often, fails at the bank and turns authorized later; the rest is the baseline', () => {
  const cause = kase.injection.cause;
  assert.deepEqual(Object.keys(cause).sort(), ['affected_orders', 'kind', 'starts_at']);
  assert.deepEqual(cause.affected_orders, kase.orders.filter(o => o.status === 'failed' && o.payment.status !== 'failed').map(o => o.woo_id));
  const before = o => o.payment.created_at < START;
  assert.deepEqual(kase.orders.filter(before), baseline.orders.filter(before));
  // Pooled over 20 seeds, as one seed's ~40 orders a day are too few to hold a share.
  const pool = [kase, ...Array.from({ length: 19 }, (_, i) => buildCase({ ...spec, seed: `sweep-${i + 1}`, rows }))]
    .flatMap(w => w.orders.filter(o => o.payment.created_at >= START && o.payment.created_at < NOW));
  const share = pool.filter(o => o.status === 'failed' && o.payment.status !== 'failed').length / pool.length;
  assert.ok(share > 0.4 && share < 0.56, `${share.toFixed(3)} of ${pool.length} orders`);
  const rate = method => pool.filter(o => o.payment.method === method && o.status === 'failed' && o.payment.status !== 'failed').length / pool.filter(o => o.payment.method === method).length;
  assert.ok(rate('upi') > rate('card'));
  for (const o of pool.filter(x => x.status === 'failed' && x.payment.status !== 'failed')) {
    const p = o.payment;
    assert.equal(p.failed_at, p.created_at + 600, 'Razorpay times the payment out after 10 minutes');
    assert.ok(o.failed_at > p.failed_at && o.failed_at <= p.failed_at + 30, 'the checkout tells the store at once');
    assert.ok(p.authorized_at >= p.failed_at + 300 && p.authorized_at <= p.failed_at + 6 * HOUR, 'minutes to hours later');
    assert.ok(p.authorized_at - p.created_at > 12 * 60, 'after the auto-capture timeout, so nothing captures it');
    assert.equal(p.refunds[0].created_at, p.created_at + 3 * DAY);
  }
});

test('its records differ from #670\'s: a failed attempt before the authorization, no #670 notes, no plugin change', async () => {
  const order = lateBy(kase, NOW)[0], p = order.payment;
  const { sim, clock, call } = open(p.created_at);
  const payment = async () => (await call('fetch_payment', { payment_id: p.id })).result;
  // Created, then failed with Razorpay's timeout error, then authorized with the error gone.
  assert.equal((await payment()).status, 'created');
  clock.now = p.failed_at;
  const failed = await payment();
  assert.deepEqual([failed.status, failed.captured, failed.error_code, failed.error_reason, failed.error_source, failed.error_step],
    ['failed', false, 'BAD_REQUEST_ERROR', 'payment_timed_out', 'customer', 'payment_authentication']);
  assert.equal(failed.error_description, 'Payment was not completed on time.');
  for (const [key, value] of Object.entries(failed)) {
    assert.ok(Object.hasOwn(docs.payment.fields, key), `${key} is a documented payment field`);
    assert.ok(docs.payment.fields[key].split('|').includes(value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value), key);
  }
  assert.deepEqual(await deliveriesFor(sim, p, clock.now), [], 'the plugin subscribes to no failure event');
  clock.now = order.failed_at;
  const wc = (await call('wc_get_order', { order_id: order.woo_id })).result;
  assert.equal(wc.order.status, 'failed');
  assert.equal('date_paid' in wc.order, false);
  assert.deepEqual(wc.notes.map(n => n.note), [`Razorpay OrderId: ${p.order_id}`,
    'Transaction Failed: Payment was not completed on time.<br/>', 'Order status changed from Pending payment to Failed.']);
  assert.ok(wc.notes.every(n => !PLUGIN_670_NOTES.test(n.note)));
  clock.now = p.authorized_at;
  const authorized = await payment();
  assert.equal(authorized.status, 'authorized');
  assert.equal('error_code' in authorized, false);
  // payment.authorized arrives after the store marked the order Failed; the order stays Failed.
  const log = await deliveriesFor(sim, p, clock.now);
  assert.deepEqual(log.map(d => [d.event, d.created_at, d.attempts.map(a => a.response_code)]), [['payment.authorized', p.authorized_at, [200]]]);
  assert.ok(log[0].created_at > order.failed_at);
  assert.equal((await call('wc_get_order', { order_id: order.woo_id })).result.order.status, 'failed');
  const plugin = async () => (await call('wc_system_status', {})).result.active_plugins.find(x => x.plugin.startsWith('woo-razorpay')).version;
  assert.equal(await plugin(), '4.8.6', 'no plugin fault: the store runs the baseline plugin');
  sim.close();

  // #670 on the same seed and start: its payment goes straight to authorized, delivered before the order fails,
  // with the plugin's #670 notes on 4.8.8.
  const other = buildCase({ ...spec, cause: { kind: 'plugin_670', starts_at: START }, rows });
  const o670 = other.orders.find(o => o.status === 'failed' && o.payment.status !== 'failed' && o.failed_at < NOW);
  const s670 = open(o670.failed_at, other);
  assert.equal((await s670.call('fetch_payment', { payment_id: o670.payment.id })).result.status, 'authorized');
  const log670 = await deliveriesFor(s670.sim, o670.payment, o670.failed_at);
  assert.deepEqual(log670.map(d => [d.event, d.created_at]), [['payment.authorized', o670.payment.created_at]]);
  assert.ok(log670[0].created_at < o670.failed_at);
  assert.ok((await s670.call('wc_get_order', { order_id: o670.woo_id })).result.notes.some(n => PLUGIN_670_NOTES.test(n.note)));
  s670.sim.close();
});

test('the Razorpay, WooCommerce and GA4 tools agree on a late-authorization case as of now', async () => {
  const { sim, clock, call } = open(NOW);
  const from = fromStoreTime('2026-11-18T00:00:00');
  // Razorpay: every payment since the cause started reads as its record says as of now.
  const payments = [];
  for (let cursor = null, first = true; first || cursor; first = false) {
    const page = await call('fetch_all_payments', { from: START, to: NOW, cursor });
    payments.push(...page.result.items);
    cursor = page.cursor;
  }
  const since = kase.orders.filter(o => o.payment.created_at >= START && o.payment.created_at <= NOW);
  assert.equal(payments.length, since.length);
  // A background failure is created, then failed, and is never authorized.
  const expected = o => (o.payment.failed_at === undefined ? (o.payment.captured_at <= NOW ? 'captured' : 'authorized')
    : NOW < o.payment.failed_at ? 'created' : !(o.payment.authorized_at <= NOW) ? 'failed' : 'authorized');
  const byId = new Map(since.map(o => [o.payment.id, o]));
  assert.deepEqual(payments.map(p => [p.id, p.status]), payments.map(p => [p.id, expected(byId.get(p.id))]));
  assert.ok(payments.some(p => p.status === 'authorized' && byId.get(p.id).payment.authorized_at), 'late authorizations by now');
  // WooCommerce: the same orders, failed where the store was told the payment failed, paid otherwise.
  const orders = [];
  for (let cursor = null, first = true; first || cursor; first = false) {
    const page = await call('wc_list_orders', { after: storeTime(START), before: storeTime(NOW), cursor });
    orders.push(...page.result);
    cursor = page.cursor;
  }
  const placed = kase.orders.filter(o => o.created_at >= START && o.created_at <= NOW);
  const state = o => (o.failed_at <= NOW ? 'failed' : o.paid_at <= NOW ? 'processing' : 'pending');
  assert.deepEqual(orders.map(o => [o.id, o.status]), placed.map(o => [o.woo_id, state(o)]));
  // GA4: purchases are the orders paid by now, and their revenue is store revenue.
  const report = await call('ga4_run_report', { dateRanges: [{ startDate: '2026-11-18', endDate: 'today' },
    { startDate: '2026-11-11', endDate: '2026-11-17' }], dimensions: [],
    metrics: [{ name: 'ecommercePurchases' }, { name: 'purchaseRevenue' }], cursor: null });
  const [[purchases, revenue], week] = report.result.rows.map(row => row.metricValues.map(v => Number(v.value)));
  const paid = kase.orders.filter(o => o.paid_at >= from && o.paid_at <= NOW);
  assert.equal(purchases, paid.length);
  assert.equal(Math.round(revenue * 100), storeRevenue(kase, from, NOW + 1));
  const lastWeek = fromStoreTime('2026-11-11T00:00:00');
  assert.equal(week[0], baseline.orders.filter(o => o.paid_at >= lastWeek && o.paid_at < from).length, 'the week before the cause is as the baseline has it');
  // The capture settings say why nothing captures a late authorization.
  const settings = (await call('capture_settings', {})).result;
  assert.deepEqual([settings.capture, settings.auto_capture_timeout_minutes, settings.manual_capture_timeout_minutes], ['automatic', 12, 4320]);

  // The money is recoverable: a capture is refused while the payment reads failed, and lands once it is authorized;
  // an uncaptured one is refunded when the capture window ends.
  const [held, refunded] = lateBy(kase, NOW);
  clock.now = held.payment.failed_at;
  assert.equal((await sim.backend.capturePayment({ payment_id: held.payment.id, amount_paise: held.payment.amount_paise })).http, 400);
  clock.now = NOW;
  assert.equal((await sim.backend.capturePayment({ payment_id: held.payment.id, amount_paise: held.payment.amount_paise })).http, 200);
  clock.now = refunded.payment.created_at + 3 * DAY;
  const gone = (await call('fetch_payment', { payment_id: refunded.payment.id })).result;
  assert.deepEqual([gone.status, gone.amount_refunded, gone.captured], ['refunded', refunded.payment.amount_paise, false]);
  sim.close();
});

test('the world hash covers what the cause serves: the failed attempt\'s times and error, and the cause\'s settings', () => {
  assert.notEqual(kase.hash, baseline.hash);
  assert.equal(buildCase({ ...spec, rows }).hash, kase.hash);
  const order = lateBy(kase, NOW)[0];
  const moved = (change) => {
    const w = structuredClone(kase);
    change(w.orders.find(o => o.woo_id === order.woo_id).payment);
    return worldHash(w);
  };
  assert.equal(moved(() => {}), kase.hash);
  assert.notEqual(moved(p => { p.authorized_at += 1; }), kase.hash);
  assert.notEqual(moved(p => { p.failed_at += 1; }), kase.hash);
  assert.notEqual(moved(p => { p.error.reason = 'payment_failed'; }), kase.hash);
  const version = structuredClone(kase.version);
  version.causes.late_authorization.authorized_after_s = [300, 21601];
  assert.notEqual(worldHash({ ...kase, version }), kase.hash);
  version.capture.auto_capture_timeout_minutes = 4320;
  assert.notEqual(worldHash({ ...kase, version: { ...kase.version, capture: version.capture } }), kase.hash);
});

// Whether `text` is `template` with its placeholders filled (as tests/e1-messages.test.mjs reads it).
const fills = (template, text) => new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`).test(text);

test('late-authorization messages: about 1 in 4 affected customers writes, once, from its own bank, after Failed', () => {
  let writers = 0, total = 0;
  for (const seed of [spec.seed, 'sweep-1', 'sweep-2', 'sweep-3']) {
    const built = seed === spec.seed ? kase : buildCase({ ...spec, seed, rows });
    const { affected_orders } = built.injection.cause;
    const ids = new Set(affected_orders.map(woo => razorpayId(built.version.id, seed, `late_authorization|${woo}`, 'msg')));
    const mine = built.messages.filter(m => ids.has(m.id));
    const byEmail = new Map(built.orders.map(o => [customerFor(built.version, seed, o.index).email, o]));
    const senders = mine.map(m => byEmail.get(m.email));
    assert.ok(senders.every(o => affected_orders.includes(o.woo_id)), 'only the cause\'s orders write');
    assert.equal(new Set(senders).size, senders.length, 'each writes once');
    for (const [i, m] of mine.entries()) {
      const failedAt = senders[i].failed_at;
      assert.ok(m.created_at >= failedAt + 600 && m.created_at <= failedAt + 2 * DAY, `${m.id} comes 10 min to 2 days after Failed`);
      assert.ok(MESSAGE_BANK.late_authorization.some(t => fills(t, m.text)), `${m.id} comes from the late-authorization bank`);
      assert.ok(!MESSAGE_BANK.plugin_670.some(t => fills(t, m.text)), `${m.id} is not a #670 text`);
    }
    assert.ok(built.messages.length > mine.length, 'background messages are still there');
    writers += mine.length; total += affected_orders.length;
  }
  assert.ok(writers / total > 0.2 && writers / total < 0.3, `${writers} of ${total} write`);
});

test('nothing a late-authorization test was shown leaks the build or the future', () => {
  assert.ok(seen.length >= 13, `${seen.length} envelopes`); // the fewest the tests above make
  for (const { envelope, now } of seen) assert.deepEqual(scanForLeaks(envelope, { now }), []);
});
