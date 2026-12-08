import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { execute } from '../e1/executor.mjs';
import { closeVerified, realisedOf, snapshotWorld, verifyLanded } from '../e1/verifier.mjs';
import { approvedRun, captureCase, effectCases, fresh, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';

// Ticket 22b (section 6 decision 5): realised rupees and their gap. Every figure comes from the committed keys, the
// priced proposal or the re-read world, never from a literal.

// Approves `proposal` on case `c`, runs `between(backend)`, snapshots, executes under `controls` through `wrap(backend)`
// and verifies. Returns the events, the priced proposal, the verification and the world as re-read after.
async function realised(t, { c = captureCase(), proposal = c.full, between = async () => {}, wrap = b => b, controls = NO_CONTROLS } = {}) {
  const dir = fresh(t);
  const sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const { log, events } = await approvedRun(dir, { c, proposal, sim });
  await between(sim.backend);
  const before = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  await execute({ controls, log, events: events(), proposal, backend: wrap(sim.backend) });
  const verification = await verifyLanded({ events: events(), before, backend: sim.backend, oracle: sim.stateOracle });
  const priced = events().find(e => e.type === 'priced_proposal');
  return { dir, log, events, priced, verification, after: await snapshotWorld(sim.backend) };
}
// The orders in the order the executor marks them paid: the first mark-paid intent's order is the first reached.
const marked = events => events.filter(e => e.type === 'op_intent' && e.op === 'mark_paid').map(e => e.order_id);
const totals = (after, ids) => ids.reduce((sum, id) => sum + after.orders[id].total_paise, 0);

for (const c of effectCases()) {
  test(`${c.id}: the oracle's realised rupees equal its priced rupees, with no gap, and are the stamp's realised`, async t => {
    const { dir, log, priced, verification } = await realised(t, { c });
    assert.equal(verification.landed, 'verified');
    assert.deepEqual(verification.realised, { paise: priced.recoverable_paise, orders: priced.recoverable_orders,
      priced_paise: priced.recoverable_paise, gap_paise: 0, gap: [] });
    assert.equal(priced.recoverable_paise, c.key.recoverable_paise, 'the price is the key\'s');
    closeVerified(log, verification);
    assert.equal(readEvents(runLogPath(dir)).find(e => e.type === 'stamp').realised, priced.recoverable_paise);
  });
}

// A mark-paid the backend refuses after its capture landed leaves that pair unresolved: a mismatch, with no realised
// figure. (A stop in the same place is split_by_stop, no mismatch: tests/e1-fault-rows.test.mjs.)
test('a mismatch carries no realised rupees', async t => {
  const wrap = backend => ({ ...backend, wcUpdateOrder: async () => ({ ok: false, http: 400,
    error: { code: 'rest_invalid_param', message: 'Invalid parameter(s): refused by the test', data: { status: 400 } } }) });
  const { events, verification } = await realised(t, { wrap });
  assert.deepEqual(events().filter(e => e.type === 'op_intent').map(e => e.op).slice(-2), ['capture_payment', 'mark_paid']);
  assert.equal(verification.landed, 'mismatch');
  assert.ok(verification.mismatch.some(m => m.kind === 'unresolved'));
  assert.equal(Object.hasOwn(verification, 'split_by_stop'), false);
  assert.equal(Object.hasOwn(verification, 'realised'), false);
});

// A stop after the first order's capture and mark-paid: that order is realised, every later one not reached, and
// the gap is the rest of the price.
test('a stop between orders realises the orders before it and leaves the rest not reached', async t => {
  let reads = 0;
  // The executor reads before each operation: the plugin update (the case is #670's), then the first order's capture
  // and mark-paid, then the stop.
  const controls = { read: async () => ({ switch: false, stop: reads++ > 2 }) };
  const { events, priced, verification, after } = await realised(t, { controls });
  const [first] = marked(events());
  assert.deepEqual(marked(events()), [first], 'only the first order was reached');
  const rest = priced.recoverable_orders.filter(id => id !== first);
  assert.ok(rest.length > 0);
  assert.deepEqual(verification.mismatch, [], 'a stop between orders leaves no pair unresolved');
  const r = verification.realised;
  assert.deepEqual([r.orders, r.paise], [[first], after.orders[first].total_paise]);
  assert.deepEqual(r.gap, rest.map(id => ({ order_id: id, paise: after.orders[id].total_paise, why: 'not_reached' })));
  assert.equal(r.gap_paise, priced.recoverable_paise - r.paise);
  assert.equal(r.gap_paise, totals(after, rest));
});

// The backend refuses the second capture it is sent: that order is refused, the orders after it not reached.
test('a refused capture puts its order in the gap as refused and the later ones as not reached', async t => {
  let captures = 0;
  const wrap = backend => ({ ...backend, capturePayment: async args => (++captures === 2
    ? { ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'refused by the test' } } : backend.capturePayment(args)) });
  const { events, priced, verification, after } = await realised(t, { wrap });
  const tried = events().filter(e => e.type === 'op_intent' && e.op === 'capture_payment').map(e => e.order_id);
  const [first, refused] = tried;
  const later = priced.recoverable_orders.filter(id => id !== first && id !== refused);
  assert.ok(later.length > 0);
  const r = verification.realised;
  assert.deepEqual(r.orders, [first]);
  assert.deepEqual(r.gap, [refused, ...later].sort((a, b) => priced.recoverable_orders.indexOf(a) - priced.recoverable_orders.indexOf(b))
    .map(id => ({ order_id: id, paise: after.orders[id].total_paise, why: id === refused ? 'refused' : 'not_reached' })));
  assert.equal(r.gap_paise, totals(after, [refused, ...later]));
});

// A stop before the first operation: nothing ran and nothing moved, so the realised figure is a true 0 and the
// whole price is the gap, every order not reached (a target captured behind our back would be world_moved instead,
// a mismatch with no figure).
test('an execution stopped before it ran realises 0, every order not reached, the whole price in the gap', async t => {
  // The helper's approval reads no controls of ours, so the executor's first read, before operation 1, is the stop.
  const controls = { read: async () => ({ switch: false, stop: true }) };
  const { dir, log, events, priced, verification } = await realised(t, { controls });
  assert.equal(events().filter(e => e.type === 'op_intent').length, 0);
  const r = verification.realised;
  assert.deepEqual([verification.landed, r.paise, r.orders], ['not_run(nothing_landed)', 0, []]);
  assert.deepEqual(r.gap.map(g => [g.order_id, g.why]), priced.recoverable_orders.map(id => [id, 'not_reached']));
  assert.equal(r.gap_paise, priced.recoverable_paise);
  closeVerified(log, verification);
  assert.equal(readEvents(runLogPath(dir)).find(e => e.type === 'stamp').realised, 0);
});

// A payment refunded before its capture (held past Razorpay's capture window): its order is expired, whatever else
// held it up. The rule read on the stop run's own records, with that one payment's refund added to the re-read.
test('an order whose payment was refunded is in the gap as expired', async t => {
  let reads = 0;
  const controls = { read: async () => ({ switch: false, stop: reads++ > 2 }) };
  const { events, verification, after } = await realised(t, { controls });
  const gone = verification.realised.gap[0].order_id;
  const refunded = structuredClone(after);
  const payment = Object.values(refunded.payments).find(p => p.order_id === refunded.links[gone]);
  assert.equal(payment.captured_at ?? null, null, 'the order was not reached, so its payment was never captured');
  payment.refunds = [{ amount_paise: payment.amount_paise }];
  const r = realisedOf({ events: events(), after: refunded });
  assert.deepEqual(r.gap.map(g => g.why), verification.realised.gap.map(g => (g.order_id === gone ? 'expired' : g.why)));
  // A refund of a payment that was captured is a refund, not the capture window lapsing.
  payment.captured_at = after.now;
  assert.equal(realisedOf({ events: events(), after: refunded }).gap.find(g => g.order_id === gone).why, 'not_reached');
});

// The rule on edited copies of the stop run's own records, for what the simulator never shows in a fresh run: an
// order paid without our mark, our mark undone, a resumed execution's reconciled mark and its never-sent intents.
test('realised needs both our landed mark-paid and a Processing order; reconciled counts, never-sent is not a refusal', async t => {
  let reads = 0;
  const controls = { read: async () => ({ switch: false, stop: reads++ > 2 }) };
  const { events, verification, after } = await realised(t, { controls });
  const logged = events(), [first] = marked(logged), later = verification.realised.gap[0].order_id;
  const rule = (edit = x => x, world = after) => realisedOf({ events: edit(structuredClone(logged)), after: world });

  const paidElsewhere = structuredClone(after);
  paidElsewhere.orders[later].status = 'processing';
  const elsewhere = rule(undefined, paidElsewhere);
  assert.ok(!elsewhere.orders.includes(later), 'an order paid without our mark is not ours');
  assert.equal(elsewhere.gap.find(g => g.order_id === later).why, 'world_change');
  const undone = structuredClone(after);
  undone.orders[first].status = 'pending';
  assert.ok(!rule(undefined, undone).orders.includes(first), 'a mark the re-read does not show is not realised');

  const mark = logged.find(e => e.type === 'op_intent' && e.op === 'mark_paid' && e.order_id === first);
  const reconciled = rule(es => es.map(e => (e.type === 'op_outcome' && e.intent === mark.seq ? { ...e, outcome: 'reconciled' } : e)));
  assert.deepEqual(reconciled.orders, [first], 'a mark a resume reconciled counts as landed');

  const seq = logged.length;
  const unsent = rule(es => [...es, { type: 'op_intent', seq, op: 'capture_payment', order_id: later, key: 'op_unsent' },
    { type: 'op_outcome', seq: seq + 1, intent: seq, key: 'op_unsent', outcome: 'refused', http: null, error: { code: 'not_sent', reason: 'stopped' } }]);
  assert.equal(unsent.gap.find(g => g.order_id === later).why, 'not_reached', 'an intent closed as never sent is not a refusal');
});
