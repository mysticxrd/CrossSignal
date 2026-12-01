import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { freezeNow, storeRevenue } from '../e1/trigger.mjs';
import { CHECK_TOOLS } from '../e1/tools/checks.mjs';
import { NOTES, createToolset, defineTool, ok } from '../e1/tools/core.mjs';
import { scanForVerdicts } from '../e1/tools/leaks.mjs';
import { paymentEvents } from '../e1/webhook.mjs';

// The oracles here count the world's own records, never through the backend or the tools, so a shared paging or
// projection bug cannot make a check and its oracle agree.
const DAY = 86400, WEEK = 7 * DAY;
const rows = loadDaily();
const START = Date.parse('2026-11-18T10:00:00+05:30') / 1000;
const toolset = createToolset(CHECK_TOOLS);
const NAMES = ['store_revenue', 'payment_outcomes', 'compare_records', 'late_authorizations', 'webhook_delivery_stats'];

function open(kind) {
  const world = buildCase({ seed: `checks-${kind}`, cause: { kind, starts_at: START }, rows });
  const now = freezeNow(world, START);
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-checks-')), 'r_c.sim.jsonl'), clock: () => now });
  const call = (name, args) => toolset.call(name, args, { backend: sim.backend });
  return { world, now, call, sim };
}
const cases = Object.fromEntries(['plugin_670', 'late_authorization', 'webhook_disabled'].map(kind => [kind, open(kind)]));

// The order's WooCommerce status as of now: its latest change by then.
const statusAt = (o, now) => [['pending', o.created_at], ['processing', o.paid_at], ['failed', o.failed_at]]
  .filter(([, at]) => at !== undefined && at <= now).sort((a, b) => a[1] - b[1]).at(-1)[0];
const within = (at, from, to) => at >= from && at <= to;
const sum = (list, f) => list.reduce((total, x) => total + f(x), 0);
const rowsOf = (result, pick, side = 'window') => result.rows.filter(pick).map(r => r[side]);
const counted = (result, pick, side) => ({ count: sum(rowsOf(result, pick, side), m => m.count), inr: sum(rowsOf(result, pick, side), m => Math.round(m.inr * 100)) / 100 });

test('the five checks meet DeepSeek\'s strict rules and are all authored', () => {
  assert.deepEqual(toolset.definitions.map(t => t.name), NAMES);
  assert.ok(CHECK_TOOLS.every(t => t.authored));
});

test('store_revenue counts placed orders by status and paid orders as the trigger does, across a page boundary', async () => {
  const { world, now, call } = cases.plugin_670;
  const from = now - 2 * DAY, to = now;
  const { result, note } = await call('store_revenue', { from, to });
  for (const [side, lo, hi] of [['window', from, to], ['week_before', from - WEEK, to - WEEK]]) {
    const placed = world.orders.filter(o => within(o.created_at, lo, hi));
    assert.ok(side === 'week_before' || placed.length > 100, 'the window must cross a 100-row page');
    for (const status of ['pending', 'processing', 'failed']) {
      const mine = placed.filter(o => statusAt(o, now) === status);
      assert.deepEqual(counted(result, r => r.orders === 'placed' && r.woocommerce_status === status, side),
        { count: mine.length, inr: sum(mine, o => o.total_paise) / 100 }, `${side} placed ${status}`);
    }
    assert.equal(counted(result, r => r.orders === 'paid', side).inr, storeRevenue(world, lo, hi + 1) / 100, `${side} paid is the trigger's figure`);
  }
  assert.match(note, /beside the same hours 7 days earlier/);
});

test('payment_outcomes totals each method\'s payments and rupees', async () => {
  const { world, now, call } = cases.plugin_670;
  const from = now - 2 * DAY, to = now;
  const { result } = await call('payment_outcomes', { from, to });
  for (const method of ['upi', 'card', 'netbanking', 'wallet']) {
    const mine = world.orders.map(o => o.payment).filter(p => p.method === method && within(p.created_at, from, to));
    assert.deepEqual(counted(result, r => r.method === method), { count: mine.length, inr: sum(mine, p => p.amount_paise) / 100 }, method);
  }
});

test('compare_records puts #670\'s Failed orders beside payments Razorpay still holds', async () => {
  const { world, now, call } = cases.plugin_670;
  const from = START, to = now;
  const { result } = await call('compare_records', { from, to });
  const placed = world.orders.filter(o => within(o.created_at, from, to));
  for (const status of ['pending', 'processing', 'failed']) {
    assert.equal(counted(result, r => r.woocommerce_status === status).count, placed.filter(o => statusAt(o, now) === status).length, status);
  }
  const failed = rowsOf(result, r => r.woocommerce_status === 'failed' && r.razorpay_status === 'authorized');
  assert.ok(failed[0]?.count > 0, 'Failed in WooCommerce, authorized at Razorpay');
  assert.equal(counted(result, r => r.woocommerce_status === 'failed' && r.razorpay_status === 'authorized', 'week_before').count, 0);
});

test('late_authorizations bands the late payments, and the week before has none', async () => {
  const { world, now, call } = cases.late_authorization;
  const from = START, to = now;
  const { result } = await call('late_authorizations', { from, to });
  const late = world.orders.map(o => o.payment).filter(p => within(p.created_at, from, to) && p.authorized_at <= now);
  assert.ok(late.length > 0);
  assert.equal(counted(result, r => r.authorized_after !== 'under 10 min').count, late.length);
  assert.equal(counted(result, r => r.authorized_after !== 'under 10 min', 'week_before').count, 0);
});

test('webhook_delivery_stats counts what the disabled webhook never delivered', async () => {
  const { world, now, call } = cases.webhook_disabled;
  const { starts_at, disabled_at } = world.injection.cause;
  const from = now - 2 * DAY, to = now;
  const { result } = await call('webhook_delivery_stats', { from, to });
  const events = world.orders.filter(o => o.payment.created_at <= to)
    .flatMap(o => paymentEvents(world.version, o.payment)).filter(([, at]) => within(at, from, to));
  assert.equal(sum(result.rows, r => r.window.deliveries), events.length);
  assert.equal(sum(result.rows, r => r.window.not_delivered), events.filter(([, at]) => at >= starts_at && at < disabled_at).length);
  assert.equal(sum(result.rows, r => r.window.delivered_first_try), events.filter(([, at]) => at < starts_at).length);
  assert.equal(sum(result.rows, r => r.week_before.not_delivered), 0);
});

test('no check result holds a record id, and the week before is null where the store has no record of it', async () => {
  for (const { world, now, call } of Object.values(cases)) {
    for (const name of NAMES) {
      const { result } = await call(name, { from: now - DAY, to: now });
      assert.doesNotMatch(JSON.stringify(result), /\b(pay|order|evt|rfnd|msg)_[0-9A-Za-z]{14}\b/, name);
      assert.ok(result.rows.every(r => Object.keys(r).every(k => !/id$/.test(k))), `${name}: no id column`);
    }
    const first = Math.min(...world.orders.map(o => o.created_at));
    const early = await call('store_revenue', { from: first + DAY, to: first + 2 * DAY });
    assert.equal(early.result.week_before, null);
    assert.ok(early.result.rows.every(r => r.week_before === null));
    assert.match(early.note, /week_before is null/);
  }
});

test('a check refuses a window of 7 days or more, or one that ends before it starts, and is empty past now', async () => {
  const { now, call } = cases.plugin_670;
  assert.equal((await call('payment_outcomes', { from: now - WEEK, to: now })).error.field, 'to');
  assert.equal((await call('payment_outcomes', { from: now, to: now - 1 })).error.field, 'from');
  assert.deepEqual((await call('payment_outcomes', { from: now + 1, to: now + DAY })).result.rows, []);
});

test('the verdict lint fails a cause name or a judgement word, and passes tool names and every note template', async () => {
  assert.ok(scanForVerdicts({ note: 'An anomaly in payments.' }).length > 0);
  assert.ok(scanForVerdicts({ rows: [{ label: 'late authorization' }] }).length > 0);
  assert.ok(scanForVerdicts({ rows: [{ outage_count: 3 }] }).length > 0, 'a key is read too');
  assert.ok(scanForVerdicts({ note: 'Matches issue #670.' }).length > 0);
  assert.deepEqual(scanForVerdicts({ note: 'Call late_authorizations again.', inr: 670 }, { toolNames: NAMES }), []);
  assert.deepEqual(scanForVerdicts({ note: 'No order 670 exists as of now (2026-11-18 23:00:00 IST).' }), [], 'an order number is not an issue');
  assert.ok(scanForVerdicts({ error: { description: 'likely an outage' } }).length > 0, 'an error is read too');
  for (const [key, template] of Object.entries(NOTES)) assert.deepEqual(scanForVerdicts(template), [], key);

  const planted = defineTool({ name: 'planted', description: 'A check that judges.', authored: true,
    schema: { type: 'object', properties: {}, required: [], additionalProperties: false }, handler: async () => ok({ verdict: 'a likely outage' }, 'Done.') });
  await assert.rejects(createToolset([planted]).call('planted', {}, { backend: cases.plugin_670.sim.backend }), /verdict/);
});
