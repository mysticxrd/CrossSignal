import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { execute, opKey, resume } from '../e1/executor.mjs';
import { cardinality } from '../e1/run-log.mjs';
import { paymentOf } from '../e1/tools/pricing.mjs';
import { closeVerified, snapshotWorld, verifyLanded } from '../e1/verifier.mjs';
import { approvedRun, captureCase, fresh, landedWrites, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';

// Ticket 25a: the fault table's rows earlier tickets left (section 6 decision 11; design in
// .scratch/e1-design/25-property-design.md). The owner chose `tag-split`: the stop is still read before every
// operation, and an order a halt leaves captured but not marked paid is labelled split_by_stop, never a mismatch. Every
// figure comes from a committed development case's key, the run log or the re-read world, never from a literal.

// Approves `which` proposal of the case (`money`, capture and mark-paid, or `full`), keeps the
// snapshot, executes under `controls` through `wrap(backend)`, lets `then(ctx)` act (a resume, a later change), and
// verifies through `read(backend)` with the simulator's state oracle.
async function faulted(t, { which = 'money', controls = NO_CONTROLS, wrap = b => b, then = async () => {}, read = b => b } = {}) {
  const dir = fresh(t);
  const c = captureCase(), proposal = c[which];
  const sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const { log, events } = await approvedRun(dir, { c, proposal, sim });
  const before = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  const result = await execute({ controls, log, events: events(), proposal, backend: wrap(sim.backend) });
  const ctx = { dir, c, proposal, sim, log, events, result };
  ctx.later = await then(ctx);
  ctx.verification = await verifyLanded({ events: events(), before, backend: read(sim.backend), oracle: sim.stateOracle });
  return ctx;
}
// Controls whose answer is `then()` from read `n` on (1-based), off before it.
const from = (n, then) => {
  let reads = 0;
  return { read: async () => (++reads >= n ? then() : { stop: false, switch: false }) };
};
const intents = (events, op) => events.filter(e => e.type === 'op_intent' && e.op === op);
const resumeOld = ({ proposal, sim, log, events }) => resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
// Closes the run as a proposed run is closed, and checks the stamp and every cardinality rule.
const closed = ({ dir, log, verification }) => {
  closeVerified(log, verification);
  const events = readEvents(runLogPath(dir));
  assert.deepEqual(cardinality(events), []);
  return events.find(e => e.type === 'stamp');
};

// The executor reads the controls before the first order's capture (read 1) and before its mark-paid (read 2).
const splitBy = (by, answer) => async t => {
  const ctx = await faulted(t, { controls: from(2, answer), then: resumeOld });
  const { result, events, verification } = ctx;
  assert.deepEqual([result.status, result.halt, result.applied.length], ['partially_applied', by, 1]);
  const [capture] = intents(events(), 'capture_payment');
  assert.deepEqual(intents(events(), 'mark_paid'), [], 'the mark-paid was never announced');
  assert.deepEqual(landedWrites(ctx.dir), [{ op: 'capture_payment', payment_id: capture.payment_id }]);
  assert.deepEqual(ctx.later, { status: 'refused', refusal: 'stopped', applied: [] }, 'going on needs a fresh approval');
  // A halt left the captured order unmarked, so the verifier labels it without a mismatch.
  assert.equal(verification.landed, 'verified');
  assert.deepEqual(verification.mismatch, []);
  assert.deepEqual(verification.split_by_stop, [{ id: capture.order_id, disagreement: 'paid_unmarked', by }]);
  assert.deepEqual(verification.resolved, []);
  assert.deepEqual(verification.realised.orders, []);
  assert.ok(verification.realised.gap.some(g => g.order_id === capture.order_id && g.why === 'not_reached'));
  assert.equal(closed(ctx).status, 'proposed');
};

test('a stop between a capture and its mark-paid: the order is split_by_stop, no mismatch, and nothing more is sent',
  splitBy('stop', () => ({ stop: true, switch: false })));
test('the switch between a capture and its mark-paid: the order is split_by_stop, no mismatch, and nothing more is sent',
  splitBy('switch', () => ({ stop: false, switch: true })));
test('an unreadable read between a capture and its mark-paid: the order is split_by_stop, no mismatch, and nothing more is sent',
  splitBy('unreadable', () => { throw new Error('disk gone'); }));

test('a mark-paid whose reply was lost, then a stop read on resume: closed unsent and split_by_stop', async t => {
  const timeout = backend => ({ ...backend, wcUpdateOrder: async () => { throw new Error('timed out'); } });
  const stopped = ({ proposal, sim, log, events }) => resume({ controls: from(1, () => ({ stop: true, switch: false })), log, events: events(), proposal, backend: sim.backend });
  const ctx = await faulted(t, { wrap: timeout, then: stopped });
  assert.equal(ctx.result.status, 'interrupted');
  assert.equal(ctx.later.status, 'partially_applied');
  const [mark] = intents(ctx.events(), 'mark_paid');
  const outcome = ctx.events().find(e => e.type === 'op_outcome' && e.intent === mark.seq);
  assert.deepEqual([outcome.outcome, outcome.error], ['refused', { code: 'not_sent', reason: 'stopped' }]);
  assert.deepEqual(ctx.verification.mismatch, []);
  assert.deepEqual(ctx.verification.split_by_stop, [{ id: mark.order_id, disagreement: 'paid_unmarked', by: 'stop' }]);
});

// What a stop did not leave stays charged. Each order here is paid but not marked, yet not by a halt between its
// capture and its mark-paid, so it is `unresolved`, a mismatch.
const unresolved = (v, id) => v.mismatch.some(m => m.kind === 'unresolved' && m.id === id);
const stopAt = n => from(n, () => ({ stop: true, switch: false }));

// The capture guard now refuses a proposal that captures without marking paid before any write, so only a run log
// from an earlier executor holds such a capture. This one is written as that executor wrote it: the capture's intent,
// the capture, its outcome, then a stop before the next capture.
test('a stop after a capture the proposal never marks paid (a log from before the guard) leaves that order unresolved', async t => {
  const dir = fresh(t), c = captureCase();
  const captureOnly = { ...c.money, effects: c.money.effects.filter(e => e.type === 'capture_payments') };
  const sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const { log, events } = await approvedRun(dir, { c, proposal: captureOnly, sim });
  const before = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  const { nonce } = events().find(e => e.type === 'decision').approval;
  const [first, second] = [...captureOnly.effects[0].order_ids].sort((a, b) => a - b);
  const p = await paymentOf(sim.backend, first), next = await paymentOf(sim.backend, second);
  const key = opKey(nonce, 'capture_payment', p.id);
  const intent = log.append('op_intent', { key, op: 'capture_payment', effect: 'capture_payments', order_id: first, payment_id: p.id, amount_paise: p.amount_paise, before: p });
  assert.equal((await sim.backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise })).ok, true);
  log.append('op_outcome', { intent: intent.seq, key, outcome: 'landed', http: 200 });
  log.append('stop', { by: 'stop', before: opKey(nonce, 'capture_payment', next.id), applied: 1 });
  const verification = await verifyLanded({ events: events(), before, backend: sim.backend, oracle: sim.stateOracle });
  assert.equal(verification.landed, 'mismatch');
  assert.equal(Object.hasOwn(verification, 'split_by_stop'), false);
  assert.ok(unresolved(verification, first));
});

// The simulator accepts only an update to Processing, so the order set back to Pending after our mark-paid landed
// is what the reader shows, as a real store would after a person's edit.
test('a stop between orders, then our landed mark-paid undone: unresolved, not split', async t => {
  let undone = null;
  const remember = async ({ events }) => { undone = intents(events(), 'mark_paid')[0].order_id; };
  const pending = o => (o.woo_id === undone ? { ...o, status: 'pending' } : o);
  const read = backend => ({ ...backend, wcListOrders: async query => {
    const reply = await backend.wcListOrders(query);
    return reply.ok ? { ...reply, body: reply.body.map(pending) } : reply;
  } });
  const ctx = await faulted(t, { controls: stopAt(3), then: remember, read });
  const [mark] = intents(ctx.events(), 'mark_paid');
  assert.equal(ctx.events().find(e => e.type === 'op_outcome' && e.intent === mark.seq).outcome, 'landed');
  assert.equal(ctx.verification.landed, 'mismatch');
  assert.equal(Object.hasOwn(ctx.verification, 'split_by_stop'), false);
  assert.ok(unresolved(ctx.verification, mark.order_id));
});

test('a stop between a capture and its mark-paid, then the order marked under another transaction: unresolved', async t => {
  const other = async ({ c, sim, events }) => {
    const [capture] = intents(events(), 'capture_payment');
    const elsewhere = c.key.recoverable_orders.find(id => id !== capture.order_id);
    await sim.backend.wcUpdateOrder(capture.order_id, { status: 'processing', transaction_id: (await paymentOf(sim.backend, elsewhere)).id, meta_data: [] });
  };
  const ctx = await faulted(t, { controls: stopAt(2), then: other });
  const [capture] = intents(ctx.events(), 'capture_payment');
  assert.equal(Object.hasOwn(ctx.verification, 'split_by_stop'), false);
  assert.ok(ctx.verification.mismatch.some(m => m.kind === 'unresolved' && m.id === capture.order_id && m.disagreement === 'transaction_differs'));
});

test('a stop between a capture and its mark-paid, then the order cancelled: unresolved, not split', async t => {
  // The simulator writes only an update to Processing, so the cancellation is what the reader shows.
  let cancelled = null;
  const remember = async ({ events }) => { cancelled = intents(events(), 'capture_payment')[0].order_id; };
  const read = backend => ({ ...backend, wcListOrders: async query => {
    const reply = await backend.wcListOrders(query);
    return reply.ok ? { ...reply, body: reply.body.map(o => (o.woo_id === cancelled ? { ...o, status: 'cancelled' } : o)) } : reply;
  } });
  const ctx = await faulted(t, { controls: stopAt(2), then: remember, read });
  assert.equal(ctx.verification.landed, 'mismatch');
  assert.equal(Object.hasOwn(ctx.verification, 'split_by_stop'), false);
  assert.ok(unresolved(ctx.verification, cancelled));
});

test('no stop: a capture reconciled on a resume that refuses targets_changed leaves its order unresolved', async t => {
  // The first capture gets a 503 and is not found landed, so its intent stays open; it lands late, someone captures
  // another target's payment, and the resume reconciles the first and refuses before any mark-paid is announced.
  const unavailable = backend => ({ ...backend, capturePayment: async () => ({ ok: false, http: 503, error: { code: 'SERVER_ERROR', description: 'test reply' } }) });
  const late = async ({ c, proposal, sim, log, events }) => {
    const [capture] = intents(events(), 'capture_payment');
    await sim.backend.capturePayment({ payment_id: capture.payment_id, amount_paise: capture.amount_paise });
    const elsewhere = await paymentOf(sim.backend, c.key.recoverable_orders.find(id => id !== capture.order_id));
    await sim.backend.capturePayment({ payment_id: elsewhere.id, amount_paise: elsewhere.amount_paise });
    return resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  };
  const ctx = await faulted(t, { wrap: unavailable, then: late });
  assert.equal(ctx.result.status, 'interrupted');
  assert.equal(ctx.later.refusal, 'targets_changed');
  assert.ok(!ctx.events().some(e => e.type === 'stop'));
  const [capture] = intents(ctx.events(), 'capture_payment');
  assert.deepEqual(intents(ctx.events(), 'mark_paid'), []);
  assert.equal(Object.hasOwn(ctx.verification, 'split_by_stop'), false);
  assert.ok(unresolved(ctx.verification, capture.order_id));
});

test('an unreadable read between orders stops there: the first order resolved, a resume under the old approval refuses', async t => {
  // Read 3 comes before the second order's capture.
  const ctx = await faulted(t, { controls: from(3, () => { throw new Error('disk gone'); }), then: resumeOld });
  assert.deepEqual([ctx.result.status, ctx.result.halt, ctx.result.applied.length], ['partially_applied', 'unreadable', 2]);
  const [capture] = intents(ctx.events(), 'capture_payment');
  assert.equal(intents(ctx.events(), 'capture_payment').length, 1, 'nothing is announced after the stop');
  assert.equal(landedWrites(ctx.dir).length, 2);
  assert.deepEqual(ctx.later, { status: 'refused', refusal: 'stopped', applied: [] });
  assert.deepEqual([ctx.verification.landed, ctx.verification.mismatch], ['verified', []]);
  assert.equal(Object.hasOwn(ctx.verification, 'split_by_stop'), false);
  assert.deepEqual(ctx.verification.resolved, [capture.order_id]);
  assert.equal(closed(ctx).status, 'proposed');
});

// A rate limit's reply, written by this test; the executor reads only its status. The executor never retries
// (section 6 item 6: eval runs never retry), so a 429 is settled by the re-read like any other 4xx.
const RATE_LIMITED = { ok: false, http: 429, error: { code: 'RATE_LIMITED', description: 'Too many requests (test reply)' } };
const secondCapture = landsFirst => backend => {
  let captures = 0;
  return { ...backend, capturePayment: async args => {
    if (++captures !== 2) return backend.capturePayment(args);
    if (landsFirst) await backend.capturePayment(args);
    return RATE_LIMITED;
  } };
};

test('a 429 not found landed is refused, stops the run, and is never sent again', async t => {
  const ctx = await faulted(t, { wrap: secondCapture(false), then: resumeOld });
  const [, limited] = intents(ctx.events(), 'capture_payment');
  assert.deepEqual([ctx.result.status, ctx.result.refusal, ctx.result.stopped_at], ['partially_applied', 'op_refused', limited.key]);
  const outcome = ctx.events().find(e => e.type === 'op_outcome' && e.intent === limited.seq);
  assert.deepEqual([outcome.outcome, outcome.http], ['refused', 429]);
  assert.deepEqual(ctx.later, { status: 'refused', refusal: 'stopped_by_refusal', applied: [] });
  assert.ok(!landedWrites(ctx.dir).some(w => w.payment_id === limited.payment_id), 'the limited capture never landed');
  assert.equal(landedWrites(ctx.dir).length, 2, 'the first order\'s capture and mark-paid, nothing after');
  assert.deepEqual([ctx.verification.landed, ctx.verification.mismatch], ['verified', []]);
});

test('a 429 whose write landed is found by the re-read, logged reconciled, and the run goes on', async t => {
  const ctx = await faulted(t, { wrap: secondCapture(true) });
  assert.equal(ctx.result.status, 'applied');
  const [, limited] = intents(ctx.events(), 'capture_payment');
  const outcome = ctx.events().find(e => e.type === 'op_outcome' && e.intent === limited.seq);
  assert.deepEqual([outcome.outcome, outcome.http], ['reconciled', 429]);
  const captured = landedWrites(ctx.dir).filter(w => w.op === 'capture_payment').map(w => w.payment_id);
  assert.equal(new Set(captured).size, captured.length, 'each capture lands once');
  assert.equal(captured.length, intents(ctx.events(), 'capture_payment').length);
  assert.deepEqual([ctx.verification.landed, ctx.verification.mismatch], ['verified', []]);
});
