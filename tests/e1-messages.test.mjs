import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { MESSAGE_BANK } from '../e1/message-bank.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { WORLD_VERSION, buildWorld, customerFor, razorpayId, worldHash } from '../e1/world.mjs';

const DAY = 86400;
const rows = loadDaily();
const at = text => Date.parse(`${text}:00+05:30`) / 1000;
const START = at('2026-11-18T10:00');
const spec = { seed: 'case-670', cause: { kind: 'plugin_670', starts_at: START } };
const world = buildCase({ ...spec, rows });
const baseline = buildWorld({ seed: spec.seed, rows });
const SEEDS = ['case-670', ...Array.from({ length: 9 }, (_, i) => `sweep-${i + 1}`)];
// A cause's messages are the case's whose ids its affected orders give; nothing in a record marks them (no giveaways).
const causeMessages = built => {
  const { kind, affected_orders } = built.injection.cause;
  const ids = new Set(affected_orders.map(woo => razorpayId(built.version.id, built.seed, `${kind}|${woo}`, 'msg')));
  return built.messages.filter(m => ids.has(m.id));
};
const sender = (w, m) => w.orders.find(o => customerFor(w.version, w.seed, o.index).email === m.email);

// Whether `text` is `template` with its placeholders filled.
const fills = (template, text) => new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`).test(text);

// Every message has list_messages' shape (ticket 09) and is written by the store's customer of one order, placed
// before it; order_ref is that order's number, and only when the text names it.
function checkMessages(w) {
  const byEmail = new Map(w.orders.map(o => [customerFor(w.version, w.seed, o.index).email, o]));
  assert.equal(new Set(w.messages.map(m => m.id)).size, w.messages.length, 'ids are unique');
  for (const [i, m] of w.messages.entries()) {
    assert.deepEqual(Object.keys(m), ['id', 'created_at', 'email', 'phone', 'text', 'order_ref']);
    assert.match(m.id, /^msg_[0-9A-Za-z]{14}$/);
    assert.ok(Number.isInteger(m.created_at) && m.created_at >= w.starts_at && m.created_at < w.ends_at, m.id);
    assert.ok(typeof m.text === 'string' && m.text.length > 0 && m.text.length <= 280, m.id);
    assert.doesNotMatch(m.text, /\{\w+\}/, 'every placeholder is filled');
    const order = byEmail.get(m.email);
    assert.ok(order && order.created_at < m.created_at, `${m.id} comes from a customer with an earlier order`);
    assert.equal(m.phone, customerFor(w.version, w.seed, order.index).phone);
    if (m.order_ref === null) assert.doesNotMatch(m.text, /order #?\d{5}/i);
    else { assert.equal(m.order_ref, String(order.woo_id)); assert.ok(m.text.includes(m.order_ref)); }
    const prev = w.messages[i - 1];
    if (prev) assert.ok(prev.created_at < m.created_at || (prev.created_at === m.created_at && prev.id < m.id), 'sorted by created_at, then id');
  }
}

test('background messages: about 3 a day in every world, each from an earlier customer, in list_messages\' shape', () => {
  checkMessages(baseline);
  checkMessages(world);
  assert.deepEqual(buildWorld({ seed: spec.seed, rows }).messages, baseline.messages, 'the seed decides them');
  assert.notDeepEqual(buildWorld({ seed: 'other', rows }).messages, baseline.messages);
  assert.deepEqual(buildCase({ seed: spec.seed, rows }).messages, baseline.messages, "a case with no cause has the baseline's");
  // A background text fits its sender's order as the case left it: a wait is at least 2 days old, and a parcel
  // arrives at least 4 days after a payment, so never for an order #670 marked Failed.
  const { waiting, delivered } = MESSAGE_BANK.background;
  for (const w of [baseline, world]) {
    for (const m of w.messages) {
      const o = sender(w, m);
      if (waiting.some(t => fills(t, m.text))) assert.ok(o.created_at <= m.created_at - 2 * DAY, m.text);
      if (delivered.some(t => fills(t, m.text))) assert.ok(o.paid_at <= m.created_at - 4 * DAY, `${o.status}: ${m.text}`);
    }
  }
  // The cause leaves every background message's time in place, and moves only a sender it rules out.
  const background = world.messages.filter(m => !causeMessages(world).includes(m));
  const times = new Map(baseline.messages.map(m => [m.id, m.created_at]));
  assert.ok(background.every(m => times.get(m.id) === m.created_at));
  assert.ok(background.length >= baseline.messages.length - 10);
  // A day's count is Poisson with mean 3, so bounds, not exact counts: 42 days of one seed, then 10 seeds pooled.
  const perDay = SEEDS.map(seed => buildWorld({ seed, rows }).messages.length / baseline.days.length);
  for (const rate of perDay) assert.ok(rate > 2 && rate < 4, `${rate} a day`);
  const pooled = perDay.reduce((s, r) => s + r, 0) / perDay.length;
  assert.ok(pooled > 2.6 && pooled < 3.3, `${pooled} a day pooled`);
});

test('#670 messages: about 1 in 4 affected customers writes, once, only after the order is marked Failed', () => {
  const affected = new Set(world.injection.cause.affected_orders);
  let writers = 0, total = 0;
  for (const seed of SEEDS.slice(0, 4)) {
    const built = buildCase({ ...spec, seed, rows });
    const cause = causeMessages(built), byEmail = new Map(built.orders.map(o => [customerFor(built.version, seed, o.index).email, o]));
    const senders = cause.map(m => byEmail.get(m.email));
    assert.ok(senders.every(o => built.injection.cause.affected_orders.includes(o.woo_id)), 'only the cause\'s orders write');
    assert.equal(new Set(senders).size, senders.length, 'each writes once');
    for (const [i, m] of cause.entries()) {
      const failedAt = senders[i].failed_at;
      assert.ok(m.created_at >= failedAt + 600 && m.created_at <= failedAt + 2 * DAY, `${m.id} comes 10 min to 2 days after Failed`);
      assert.ok(MESSAGE_BANK.plugin_670.some(t => fills(t, m.text)), `${m.id} comes from the #670 bank`);
    }
    writers += cause.length; total += built.injection.cause.affected_orders.length;
  }
  assert.ok(affected.size > 500);
  assert.ok(writers / total > 0.2 && writers / total < 0.3, `${writers} of ${total} write`);
});

test('the world hash covers the messages, and the simulator\'s state hash agrees', () => {
  assert.equal(worldHash(world), world.hash, 'the case builder hashes after the messages are in');
  const cause = causeMessages(world);
  assert.ok(cause.length > 0);
  assert.notEqual(worldHash({ ...world, messages: world.messages.filter(m => !cause.includes(m)) }), world.hash, "the cause's messages are hashed");
  const edited = world.messages.map((m, i) => (i === 0 ? { ...m, text: `${m.text}!` } : m));
  assert.notEqual(worldHash({ ...world, messages: edited }), world.hash, 'changing one message changes the hash');
  assert.notEqual(worldHash({ ...baseline, messages: baseline.messages.slice(1) }), baseline.hash);
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-msg-')), 'r_msg.sim.jsonl'), clock: () => START });
  assert.equal(sim.stateHash(), world.hash);
  sim.close();
});

test('every bank text fits in 280 characters filled with the longest values, and a cause with no bank is refused', () => {
  const longest = { order: '99999', amount: '9999999', method: 'netbanking',
    item: WORLD_VERSION.catalog.reduce((a, c) => (c.name.length > a.length ? c.name : a), '') };
  const { background, ...causes } = MESSAGE_BANK;
  for (const [family, texts] of Object.entries({ ...causes, background: Object.values(background).flat() })) {
    assert.ok(texts.length >= 8, `${family} has a bank`);
    for (const t of texts) assert.ok(t.replace(/\{(\w+)\}/g, (_, f) => longest[f]).length <= 280, t);
    assert.ok(texts.some(t => t.includes('{order}')) && texts.some(t => !t.includes('{order}')), `${family} has messages with and without an order number`);
  }
  const noBank = { ...WORLD_VERSION, messages: { ...WORLD_VERSION.messages, bank: { background: MESSAGE_BANK.background } } };
  assert.throws(() => buildCase({ ...spec, version: noBank, rows }), /cause plugin_670 has no message bank/);
});
