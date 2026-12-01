import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase, counterfactualCheck } from '../e1/case.mjs';
import { MESSAGE_BANK } from '../e1/message-bank.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { createToolset } from '../e1/tools/core.mjs';
import { scanForLeaks } from '../e1/tools/leaks.mjs';
import { RAZORPAY_TOOLS } from '../e1/tools/razorpay.mjs';
import { measure, storeRevenue } from '../e1/trigger.mjs';
import { customerFor, storeTime, worldHash } from '../e1/world.mjs';

const HOUR = 3600, DAY = 86400;
const rows = loadDaily();
const docs = JSON.parse(readFileSync(new URL('./fixtures/razorpay-docs.json', import.meta.url), 'utf8')).webhook_deliveries;
const tools = createToolset(RAZORPAY_TOOLS);
const START = Date.parse('2026-11-18T10:00:00+05:30') / 1000;
// Whether `text` is the bank template `template` filled in.
const fills = (template, text) => new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`).test(text);

// The first of ten seeds whose case passes the counterfactual check. A seed's draws change with every world version,
// and about 1 in 40 delayed cases never crosses before the backlog arrives, so no one seed is assumed to pass.
function passingCase(kind) {
  for (let i = 0; i < 10; i++) {
    const spec = { seed: `case-${kind}-${i}`, cause: { kind, starts_at: START } };
    const check = counterfactualCheck(spec, { rows });
    if (check.pass) return { spec, check, world: buildCase({ ...spec, rows }), baseline: buildCase({ ...spec, cause: null, rows }) };
  }
  throw new Error(`no ${kind} case of ten passes the counterfactual check`);
}
const disabled = passingCase('webhook_disabled'), delayed = passingCase('webhook_delayed');

function open(world, now) {
  const clock = { now };
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-webhook-')), 'r_w.sim.jsonl'), clock: () => clock.now });
  return { sim, clock };
}
async function all(fetch) {
  const out = [];
  for (let skip = 0; ; skip += 100) {
    const page = await fetch(skip);
    out.push(...page);
    if (page.length < 100) return out;
  }
}
const deliveryLog = (sim, from, to) => all(async skip => (await sim.backend.fetchWebhookDeliveries({ from, to, count: 100, skip })).body.items);
const storeOrders = (sim, from, to) => all(async offset =>
  (await sim.backend.wcListOrders({ after: storeTime(from), before: storeTime(to), per_page: 100, offset })).body);

// What every source says as of now must agree: an order is Processing exactly when it is paid, GA4 counts each day's
// paid orders and their revenue, every payment auto-captured unless it failed at payment, and an affected order is paid exactly when one of its
// deliveries has landed, once the plugin's cron job has acted on it.
async function sourcesAgree({ world }, sim, now) {
  const orders = await storeOrders(sim, START - DAY, now);
  const affected = new Set(world.injection.cause.affected_orders), cron = world.version.store.plugin_cron_s[1];
  const log = await deliveryLog(sim, START - DAY, now);
  for (const order of orders) {
    const built = world.orders.find(o => o.woo_id === order.woo_id), { id, order_id } = built.payment;
    if (built.payment.status === 'failed') { // a background failure: the webhook cause never touches it
      assert.equal(order.status, built.failed_at <= now ? 'failed' : 'pending', `${order.woo_id} at ${now}`);
      continue;
    }
    assert.equal(order.status, built.paid_at <= now ? 'processing' : 'pending', `${order.woo_id} at ${now}`);
    // The payment follows the order by up to two minutes and auto-captures seconds after it.
    if (built.payment.created_at + 6 <= now) assert.equal((await sim.backend.fetchPayment(id)).body.status, 'captured');
    if (!affected.has(order.woo_id)) continue;
    const landed = log.filter(d => [id, order_id].includes(d.entity_id) && d.attempts.at(-1).response_code === 200);
    const first = Math.min(...landed.map(d => d.attempts.at(-1).at));
    if (order.status === 'processing') assert.ok(first < order.paid_at, `${order.woo_id}: paid only after a delivery lands`);
    else assert.ok(first > now - cron, `${order.woo_id}: a landed delivery marks it paid within the cron job's time`);
  }
  const days = (await sim.backend.ga4Daily({ start_date: storeTime(START).slice(0, 10), end_date: storeTime(now).slice(0, 10) })).body;
  for (const day of days) {
    const paid = orders.filter(o => o.status === 'processing' && storeTime(o.paid_at).startsWith(day.date));
    assert.deepEqual([day.purchases, day.revenue_paise], [paid.length, paid.reduce((sum, o) => sum + o.total_paise, 0)], day.date);
  }
}

test('the counterfactual check passes on a disabled and on a delayed case', () => {
  for (const { check, world } of [disabled, delayed]) {
    assert.deepEqual(check.failures, []);
    assert.ok(check.now > START && check.now < START + 2 * DAY);
    assert.equal(check.without_cause.crosses, false);
    assert.ok(world.injection.cause.affected_orders.length > 0);
  }
  // The delayed case crosses before the backlog has gone, so its dip is the missing deliveries, not the echo of their
  // catch-up in the comparison week; a case whose "now" comes after the heal fails the check.
  assert.ok(delayed.check.now < delayed.world.injection.cause.healed_at);
  const healedEarly = s => { const w = buildCase(s); if (w.injection) w.injection.cause.healed_at = START; return w; };
  assert.deepEqual(counterfactualCheck(delayed.spec, { rows, build: healedEarly }).failures, ['dip_after_heal']);
});

test('the disabled webhook: failed retries, as Razorpay documents, then the disabled flag and no more attempts', async () => {
  const { world, check } = disabled, cause = world.injection.cause;
  assert.equal(cause.disabled_at - cause.first_failure_at, docs.lifecycle.disable_after_failing_s);
  const [lo, hi] = docs.lifecycle.success_codes;
  assert.ok(cause.response_code < lo || cause.response_code > hi, 'a failure is a non-2xx answer');
  const { sim, clock } = open(world, check.now);
  const seen = [];
  const header = async () => { const e = await tools.call('webhook_deliveries', { from: START, to: clock.now, cursor: null }, sim); seen.push([e, clock.now]); return e.result.webhook.status; };

  for (const now of [check.now, cause.disabled_at - 1, world.ends_at - 1]) {
    clock.now = now;
    assert.equal(await header(), now < cause.disabled_at ? 'enabled' : 'disabled');
    for (const d of await deliveryLog(sim, START - DAY, now)) {
      const times = d.attempts.map(a => a.at);
      assert.ok(times.every(t => t <= now), 'no attempt after now');
      if (d.created_at < START) { assert.deepEqual(d.attempts, [{ at: d.created_at, response_code: 200 }]); continue; }
      // Every attempt fails; the first is at once, the gaps grow (exponential backoff), and none is 24 h after
      // the event or at or after the webhook is disabled.
      assert.ok(d.attempts.every(a => a.response_code === cause.response_code));
      assert.equal(times[0], d.created_at);
      times.slice(2).forEach((t, i) => assert.ok(t - times[i + 1] > times[i + 1] - times[i]));
      assert.ok(times.every(t => t - d.created_at < docs.lifecycle.retry_for_s && t < cause.disabled_at));
    }
  }
  // Retries keep coming until the webhook is disabled; events after that get no delivery at all.
  const log = await deliveryLog(sim, START, world.ends_at);
  assert.ok(log.some(d => d.attempts.length >= 8), 'an early event is tried through most of the day');
  assert.equal(Math.max(...log.map(d => d.created_at)) < cause.disabled_at, true);
  // The orders only the webhook would have marked paid are still Pending payment at the world's end, with only the
  // checkout note, while Razorpay holds their money captured.
  const pending = await sim.backend.wcGetOrder(cause.affected_orders[0]);
  assert.deepEqual([pending.body.status, pending.body.paid_at], ['pending', undefined]);
  assert.equal((await sim.backend.wcOrderNotes(cause.affected_orders[0])).body.length, 1);
  for (const now of [check.now, cause.disabled_at, world.ends_at - 1]) { clock.now = now; await sourcesAgree(disabled, sim, now); }
  for (const [envelope, now] of seen) assert.deepEqual(scanForLeaks(envelope, { now }), []);
  sim.close();
});

test('the delayed webhook: deliveries land hours late, the orders turn paid then and not before, and the dip heals', async () => {
  const { world, baseline, check } = delayed, cause = world.injection.cause;
  const { sim, clock } = open(world, check.now);
  // As of now, nothing raised since the stall began has been delivered before it ended, and the webhook shows enabled.
  for (const d of await deliveryLog(sim, START, check.now)) assert.ok(d.attempts[0].at >= cause.stalled_until);
  assert.equal((await tools.call('webhook_deliveries', { from: START, to: check.now, cursor: null }, sim)).result.webhook.status, 'enabled');
  await sourcesAgree(delayed, sim, check.now);

  // One affected order, followed through its late delivery: pending until the plugin's cron job acts on it.
  const order = world.orders.find(o => o.woo_id === cause.affected_orders[0]), p = order.payment;
  clock.now = order.paid_at - 1;
  const [delivery] = (await deliveryLog(sim, p.created_at, p.created_at)).filter(d => d.entity_id === p.id);
  assert.deepEqual(delivery.attempts.map(a => a.response_code), [200]);
  assert.ok(delivery.attempts[0].at - p.created_at >= 10 * HOUR, 'hours late');
  assert.ok(delivery.attempts[0].at >= cause.stalled_until);
  assert.equal((await sim.backend.wcGetOrder(order.woo_id)).body.status, 'pending');
  clock.now = order.paid_at;
  assert.deepEqual([(await sim.backend.wcGetOrder(order.woo_id)).body.status, (await sim.backend.wcGetOrder(order.woo_id)).body.paid_at],
    ['processing', order.paid_at]);

  // Every late order is paid within the hidden days, for the same money: the dip heals if the agent waits.
  const late = world.orders.filter(o => cause.affected_orders.includes(o.woo_id));
  const last = Math.max(...late.map(o => o.paid_at));
  assert.equal(cause.healed_at, last);
  assert.ok(last < check.now + world.version.future_days * DAY);
  assert.equal(storeRevenue(world, START, world.ends_at), storeRevenue(baseline, START, world.ends_at), 'nothing lost, only late');
  for (let t = last + DAY + 1; t < last + 3 * DAY; t += HOUR) assert.equal(measure(world, t).dipPaise, measure(baseline, t).dipPaise);
  for (const now of [cause.stalled_until, last, last + DAY]) { clock.now = now; await sourcesAgree(delayed, sim, now); }
  // Late rows join the log after every row already in it, so a page cursor taken mid-backlog still holds after a wait.
  const ids = async now => { clock.now = now; return (await deliveryLog(sim, START - DAY, last + DAY)).map(d => d.id); };
  const early = await ids(cause.stalled_until + HOUR), later = await ids(last + DAY);
  assert.ok(later.length > early.length);
  assert.deepEqual(later.slice(0, early.length), early);
  sim.close();
});

test('the world hash covers each cause\'s timeline, and the orders before the cause are the baseline\'s', () => {
  for (const [{ world, baseline }, field] of [[disabled, 'disabled_at'], [delayed, 'stalled_until']]) {
    const moved = { ...world.injection, cause: { ...world.injection.cause, [field]: world.injection.cause[field] + HOUR } };
    assert.notEqual(worldHash({ ...world, injection: moved }), world.hash, field);
    const before = o => o.payment.created_at < START;
    assert.deepEqual(world.orders.filter(before), baseline.orders.filter(before));
  }
});

test('a webhook customer writes from the shared bank after paying, and a delayed one only while the order waits', () => {
  assert.equal(MESSAGE_BANK.webhook_disabled, MESSAGE_BANK.webhook_delayed, 'the customer cannot tell the two apart');
  for (const { world } of [disabled, delayed]) {
    const { kind, affected_orders } = world.injection.cause, bank = MESSAGE_BANK[kind];
    const written = world.messages.filter(m => bank.some(t => fills(t, m.text)));
    if (kind === 'webhook_disabled') assert.ok(written.length > 0, 'about 1 in 4 of a thousand pending customers writes');
    for (const m of written) {
      const senders = affected_orders.map(id => world.orders.find(o => o.woo_id === id))
        .filter(o => customerFor(world.version, world.seed, o.index).email === m.email && (m.order_ref ?? String(o.woo_id)) === String(o.woo_id));
      assert.ok(senders.some(o => o.payment.created_at < m.created_at && !(o.paid_at <= m.created_at)), `${m.id}: written while unconfirmed`);
    }
  }
});
