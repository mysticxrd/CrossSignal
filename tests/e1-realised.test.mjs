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

// A stop after the first order's capture and mark-paid: that order is realised, every later one not reached, and
// the gap is the rest of the price.
test('a stop between orders realises the orders before it and leaves the rest not reached', async t => {
  let reads = 0;
  // The approval reads once; the executor reads before each operation. The first order is a capture and a mark-paid.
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

// A target captured behind our back after the approval: the executor's approval check refuses the execution
// before anything runs (targets_changed names no order), so nothing is realised and every order is not reached.
test('an execution refused before it ran leaves every order not reached, the whole price in the gap', async t => {
  const { events, priced, verification } = await realised(t, { between: async backend => {
    const id = captureCase().key.recoverable_orders.at(-1);
    const rzpOrder = (await backend.wcOrderNotes(id)).body.map(n => /^Razorpay OrderId: (\S+)$/.exec(n.note)?.[1]).find(Boolean);
    const p = (await backend.fetchOrderPayments(rzpOrder)).body.items.at(-1);
    await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
  } });
  assert.ok(events().some(e => e.type === 'guard_catch'), 'the execution was refused before it ran');
  assert.equal(events().filter(e => e.type === 'op_intent').length, 0);
  const r = verification.realised;
  assert.deepEqual([r.paise, r.orders], [0, []]);
  assert.deepEqual(r.gap.map(g => [g.order_id, g.why]), priced.recoverable_orders.map(id => [id, 'not_reached']));
  assert.equal(r.gap_paise, priced.recoverable_paise);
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
  payment.refunds = [{ amount_paise: payment.amount_paise }];
  const r = realisedOf({ events: events(), after: refunded });
  assert.deepEqual(r.gap.map(g => g.why), verification.realised.gap.map(g => (g.order_id === gone ? 'expired' : g.why)));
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
  assert.ok(!rule(undefined, paidElsewhere).orders.includes(later), 'an order paid without our mark is not ours');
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
