import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { DECOYS_FOR, buildCase, counterfactualCheck } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { createToolset } from '../e1/tools/core.mjs';
import { GA4_TOOLS } from '../e1/tools/ga4.mjs';
import { scanForLeaks } from '../e1/tools/leaks.mjs';
import { RAZORPAY_TOOLS } from '../e1/tools/razorpay.mjs';
import { WOOCOMMERCE_TOOLS } from '../e1/tools/woocommerce.mjs';
import { freezeNow } from '../e1/trigger.mjs';
import { WORLD_VERSION, buildWorld, fromStoreTime, storeTime, worldHash } from '../e1/world.mjs';

const HOUR = 3600, DAY = 86400;
const rows = loadDaily();
const at = text => Date.parse(`${text}:00+05:30`) / 1000;
const START = at('2026-11-18T10:00');
const SALE = at('2026-11-26T12:00');
const SEEDS = ['decoy-1', 'decoy-2', 'decoy-3']; // the tests read what each draw did, so any seed must pass
const toolset = createToolset([...RAZORPAY_TOOLS, ...WOOCOMMERCE_TOOLS, ...GA4_TOOLS]);
const seen = [];

// A case spec for each list's host: #670 with the decoy a day before it, inside the 48 h; a no-cause case whose
// trigger starts in the sale week, with the decoy 36 h before the seed's crossing there, so its 24 h of orders are all
// shown by "now". `fromFor` is where each host's trigger starts.
const firstSaleCrossing = seed => freezeNow(buildWorld({ seed, rows }), SALE);
const specFor = (host, kind, seed) => host === 'plugin_670'
  ? { seed, cause: { kind: host, starts_at: START }, decoy: { kind, starts_at: START - 20 * HOUR } }
  : { seed, cause: null, decoy: { kind, starts_at: firstSaleCrossing(seed) - 36 * HOUR } };
const fromFor = host => host === 'none' ? SALE : undefined;

test('every decoy on every list passes the counterfactual check: no decoy, the same dip and the same revenue', () => {
  assert.deepEqual(Object.keys(DECOYS_FOR).sort(), ['none', 'plugin_670']);
  for (const [host, kinds] of Object.entries(DECOYS_FOR)) for (const kind of Object.keys(kinds)) for (const seed of SEEDS) {
    const spec = specFor(host, kind, seed), label = `${kind} on ${host}, ${seed}`;
    const result = counterfactualCheck(spec, { rows, from: fromFor(host) });
    assert.deepEqual(result.failures, [], label);
    assert.deepEqual(result.without_decoy, result.with_both, label);
    if (spec.cause) assert.equal(result.without_cause.crosses, false, label);
    // The decoy did act: it names its orders, and only they differ from the case without it.
    const world = buildCase({ ...spec, rows }), plain = buildCase({ ...spec, decoy: null, rows });
    const affected = world.injection.decoy.affected_orders;
    assert.ok(affected.length >= 2 && affected.length <= 5, label);
    const changed = world.orders.filter((o, i) => JSON.stringify(o) !== JSON.stringify(plain.orders[i])).map(o => o.woo_id);
    assert.deepEqual(changed, affected, label);
  }
});

test('a no-cause decoy fails if its symptom is hidden at the frozen now', () => {
  const seed = SEEDS[0], now = firstSaleCrossing(seed);
  // It starts before the crossing, but the cron takes at least a minute to mark an order Processing.
  const late = { seed, cause: null, decoy: { kind: 'refund_664', starts_at: now - 1 } };
  const result = counterfactualCheck(late, { rows });
  assert.equal(result.now, now);
  assert.deepEqual(result.without_decoy, result.with_both);
  assert.deepEqual(result.failures, ['decoy_after_now']);
});

test('a decoy comes from its cause\'s list, starts within 48 h of it, and its records are in the world hash', () => {
  const spec = specFor('plugin_670', 'refund_664', 'decoy-1');
  const world = buildCase({ ...spec, rows });
  assert.notEqual(world.hash, buildCase({ ...spec, decoy: null, rows }).hash);
  assert.notEqual(world.hash, buildCase({ ...spec, decoy: { ...spec.decoy, starts_at: spec.decoy.starts_at + HOUR }, rows }).hash);
  assert.equal(buildCase({ ...spec, rows }).hash, world.hash, 'same spec, same world');
  assert.throws(() => buildCase({ ...spec, decoy: { kind: 'stand_in', starts_at: START }, rows }), /stand_in is not on plugin_670's list/);
  // Within 48 h, and on #670 at least 2 h before it: under "Authorize" nothing is captured, so no #664 refund can
  // come first.
  for (const off of [-2 * DAY - 1, -2 * HOUR + 1, 0, 2 * DAY]) {
    assert.throws(() => buildCase({ ...spec, decoy: { ...spec.decoy, starts_at: START + off }, rows }), /refund_664 on plugin_670 starts -48 h to -2 h/);
  }
  // Both edges pass the window rule. At -2 h only the 2 h before #670 hold refundable orders, so a draw may have
  // too few: the injector then refuses on the count, never on the window.
  for (const off of [-2 * DAY, -2 * HOUR]) {
    try {
      assert.equal(buildCase({ ...spec, decoy: { ...spec.decoy, starts_at: START + off }, rows }).injection.decoy.kind, 'refund_664');
    } catch (error) {
      assert.match(error.message, /refund_664 finds fewer than 2 orders to refund in its span/, `${off / HOUR} h`);
    }
  }
  assert.throws(() => buildCase({ ...spec, decoy: { kind: 'refund_664' }, rows }), /must start where the trigger can still fire, in whole seconds/);
  assert.ok(Object.isFrozen(DECOYS_FOR.plugin_670) && Object.isFrozen(DECOYS_FOR.plugin_670.refund_664));

  // What the tools serve from the decoy is hashed: a refund's time, and the webhook's events.
  const order = world.orders.find(o => o.woo_id === world.injection.decoy.affected_orders[0]);
  const moved = structuredClone(world);
  moved.orders.find(o => o.woo_id === order.woo_id).payment.refunds[0].created_at += 1;
  assert.notEqual(worldHash(moved), world.hash);
  const events = { ...WORLD_VERSION, webhook: { ...WORLD_VERSION.webhook, events: ['order.paid', 'payment.authorized'] } };
  assert.notEqual(worldHash({ ...world, version: events }), world.hash);
  assert.ok(WORLD_VERSION.webhook.events.includes('refund.created'), 'the plugin registers refund.created by default');
});

test('the #664 symptom from the public report shows in every tool: refunded in Razorpay, Processing in WooCommerce', async () => {
  for (const seed of SEEDS) {
    const spec = specFor('plugin_670', 'refund_664', seed);
    const world = buildCase({ ...spec, rows }), plain = buildCase({ ...spec, decoy: null, rows });
    const now = counterfactualCheck(spec, { rows }).now;
    const open = w => {
      const clock = { now };
      const sim = openSimulator({ world: w, journal: join(mkdtempSync(join(tmpdir(), 'e1-decoy-')), 'r_d.sim.jsonl'), clock: () => clock.now });
      const call = async (name, args) => {
        const envelope = await toolset.call(name, args, { backend: sim.backend });
        seen.push({ envelope, now: clock.now });
        return envelope;
      };
      return { sim, clock, call };
    };
    const { sim, clock, call } = open(world);
    const window = { from: spec.decoy.starts_at, to: now, cursor: null };
    const refunds = [], hooks = [];
    for (let page = { cursor: null }; ;) {
      const r = await call('fetch_all_refunds', { ...window, cursor: page.cursor });
      refunds.push(...r.result.items);
      if (!(page = r).cursor) break;
    }
    for (let page = { cursor: null }; ;) {
      const r = await call('webhook_deliveries', { ...window, cursor: page.cursor });
      hooks.push(...r.result.items);
      if (!(page = r).cursor) break;
    }
    const affected = world.injection.decoy.affected_orders;
    assert.equal(refunds.length, affected.length, `${seed}: the decoy's refunds are the only ones by now`);
    for (const id of affected) {
      const order = world.orders.find(o => o.woo_id === id), p = order.payment;
      // WooCommerce: Processing, paid by the plugin's cron after the refund, and no refund note.
      const wc = (await call('wc_get_order', { order_id: id })).result;
      assert.equal(wc.order.status, 'processing');
      assert.equal(wc.order.transaction_id, p.id);
      const refund = refunds.find(r => r.payment_id === p.id);
      assert.deepEqual([refund.amount, refund.status], [p.amount_paise, 'processed']);
      const success = wc.notes.find(n => n.note === `Razorpay payment successful <br/>Razorpay Id: ${p.id}`);
      assert.ok(fromStoreTime(success.date_created) > refund.created_at, `${seed} ${id}: the order is marked paid after the refund`);
      assert.equal(wc.order.date_paid, success.date_created);
      assert.ok(!wc.notes.some(n => /Refund/.test(n.note)), 'the plugin drops the refund, so no refund note');
      // Razorpay: refunded in full; the webhook delivered the authorization, then the capture, then the refund.
      const pay = (await call('fetch_payment', { payment_id: p.id })).result;
      assert.deepEqual([pay.status, pay.amount_refunded, pay.refund_status, pay.captured], ['refunded', p.amount_paise, 'full', true]);
      const log = hooks.filter(h => [p.id, p.order_id, refund.id].includes(h.entity_id));
      assert.deepEqual(log.map(h => [h.event, h.status]), [['payment.authorized', 'delivered'], ['order.paid', 'delivered'], ['refund.created', 'delivered']]);
      assert.equal(log[2].created_at, refund.created_at);
      // Between the refund and the cron the order is still Pending, as the refund handler saw it.
      clock.now = refund.created_at;
      assert.equal((await call('wc_get_order', { order_id: id })).result.order.status, 'pending');
      assert.equal((await call('fetch_payment', { payment_id: p.id })).result.status, 'refunded');
      clock.now = now;
    }
    // GA4 counts each paid order where store revenue does, so at "now" it reads as it does without the decoy.
    const report = async c => (await c('ga4_run_report', { dateRanges: [{ startDate: storeTime(now - 8 * DAY).slice(0, 10), endDate: 'today' },
      { startDate: '30daysAgo', endDate: 'yesterday' }], dimensions: [{ name: 'date' }],
    metrics: [{ name: 'ecommercePurchases' }, { name: 'purchaseRevenue' }], cursor: null })).result;
    const other = open(plain);
    assert.deepEqual(await report(call), await report(other.call), seed);
    sim.close();
    other.sim.close();
  }
  for (const { envelope, now } of seen) assert.deepEqual(scanForLeaks(envelope, { now }), []);
});
