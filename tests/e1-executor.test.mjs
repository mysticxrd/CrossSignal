import assert from 'node:assert/strict';
import test from 'node:test';
import { execute, opKey, resume } from '../e1/executor.mjs';
import { cardinality, reopenRunLog } from '../e1/run-log.mjs';
import { paymentOf } from '../e1/tools/pricing.mjs';
import { approvedRun, captureCase, capturingCases, fresh, killedAt, landedWrites, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';

// Ticket 18a: the executor's lost-ack and crash rows of the fault table (section 6 item 11), on captures. Since the
// capture guard a capture runs only with its order's mark-paid after it, so the writes go capture, mark-paid, per
// order, and the second capture is the third write. Every figure comes from the committed development case's key and
// the run log, never from a literal.
const targets = () => [...captureCase().proposal.effects[0].order_ids].sort((a, b) => a - b);
const paymentIds = async backend => { const ids = []; for (const id of targets()) ids.push((await paymentOf(backend, id)).id); return ids; };
const ops = events => events.filter(e => e.type === 'op_intent' || e.type === 'op_outcome');
const outcomes = events => events.filter(e => e.type === 'op_outcome').map(e => [e.key, e.outcome]);
const intentsOf = (events, op) => events.filter(e => e.type === 'op_intent' && e.op === op);
// The payments captured in the simulator's journal, in the order they landed.
const capturedPayments = dir => landedWrites(dir).filter(w => w.op === 'capture_payment').map(w => w.payment_id);
const closeProposed = log => {
  log.append('stamp', { status: 'proposed', landed: 'not_run(proposed)', fixed: 'not_run(proposed)', realised: 'not_run(proposed)' });
  log.close('proposed');
};

test('every capture is announced, sent once in order id order before its mark-paid, and its outcome follows its intent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => sim.close());
  const payments = await paymentIds(sim.backend);
  const result = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.equal(result.status, 'applied');
  const nonce = events().find(e => e.type === 'decision').approval.nonce;
  const keys = targets().flatMap((id, i) => [opKey(nonce, 'capture_payment', payments[i]), opKey(nonce, 'mark_paid', id)]);
  // intent, outcome, intent, outcome ...: nothing is sent before its line is on disk, and each answer is logged.
  assert.deepEqual(ops(events()).map(e => [e.type, e.key]), keys.flatMap(k => [['op_intent', k], ['op_outcome', k]]));
  assert.deepEqual(intentsOf(events(), 'capture_payment').map(e => e.order_id), targets());
  assert.deepEqual(outcomes(events()), keys.map(k => [k, 'landed']));
  assert.deepEqual(landedWrites(dir), targets().flatMap((order_id, i) => [{ op: 'capture_payment', payment_id: payments[i] }, { op: 'update_order', order_id }]));
  for (const id of payments) assert.equal((await sim.backend.fetchPayment(id)).body.status, 'captured');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a second execution under the same approval is approval_used and writes nothing', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  const writes = landedWrites(dir).length;
  assert.deepEqual(await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend }), { status: 'refused', refusal: 'approval_used', applied: [] });
  assert.equal(events().at(-1).type, 'guard_catch');
  assert.equal(landedWrites(dir).length, writes);
});

test('a config write the world refuses stops the proposal at its own operation, before any capture', async t => {
  const dir = fresh(t);
  const c = capturingCases().find(x => !x.key.effects.includes('update_plugin'));
  const proposal = { ...c.money, effects: [...c.money.effects, { type: 'update_plugin', order_ids: [], deploy_id: null, template: null }] };
  const { sim, log, events } = await approvedRun(dir, { c, proposal });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const result = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.equal(result.status, 'refused');
  assert.deepEqual(ops(events()).map(e => [e.type, e.op ?? e.outcome]), [['op_intent', 'update_plugin'], ['op_outcome', 'refused']]);
  assert.equal(events().at(-1).error.code, 'not_modelled');
  assert.equal(landedWrites(dir).length, 0, 'the captures planned after it never ran');
});

test('an order whose payment is already captured needs no operation', async t => {
  const dir = fresh(t);
  const [first] = targets();
  const { sim, log, proposal, events } = await approvedRun(dir, { before: async backend => {
    const p = await paymentOf(backend, first);
    await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
  } });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  assert.deepEqual(intentsOf(events(), 'capture_payment').map(e => e.order_id), targets().slice(1));
  assert.deepEqual(intentsOf(events(), 'mark_paid').map(e => e.order_id), targets(), 'each order is still marked paid');
  assert.equal(capturedPayments(dir).length, targets().length, 'the earlier capture plus one per remaining target');
});

test('execution stops at the first refusal and undoes nothing', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  let calls = 0;
  const backend = { ...sim.backend, capturePayment: async args => {
    calls += 1;
    return calls === 2 ? { ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Another payment operation is in progress' } }
      : sim.backend.capturePayment(args);
  } };
  const result = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend });
  assert.equal(result.status, 'partially_applied');
  // The first order's capture and mark-paid land; the second capture is refused.
  assert.deepEqual(outcomes(events()).map(([, o]) => o), ['landed', 'landed', 'refused']);
  assert.equal(result.stopped_at, outcomes(events())[2][0]);
  assert.equal(calls, 2, 'nothing after the refusal is sent');
  assert.equal(capturedPayments(dir).length, 1, 'the landed capture stays');
  assert.equal(landedWrites(dir).length, 2, 'and so does its mark-paid');
});

test('lost ack: a capture that landed but whose reply was lost is re-read and logged reconciled, never resent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  let sends = 0;
  const backend = { ...sim.backend, capturePayment: async args => {
    sends += 1;
    const reply = await sim.backend.capturePayment(args);
    if (sends === 1) throw new Error('connection reset after sending');
    return reply;
  } };
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend })).status, 'applied');
  assert.deepEqual(outcomes(events()).map(([, o]) => o), targets().flatMap((_, i) => [i === 0 ? 'reconciled' : 'landed', 'landed']));
  assert.equal(sends, targets().length);
  assert.deepEqual(capturedPayments(dir), await paymentIds(sim.backend), 'each payment captured once');
});

test('no reply and not found landed leaves the intent open; a resume re-reads it and sends it under that intent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const timeout = { ...sim.backend, capturePayment: async () => { throw new Error('timed out'); } };
  const first = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: timeout });
  assert.equal(first.status, 'interrupted');
  assert.deepEqual(ops(events()).map(e => e.type), ['op_intent'], 'an unknown result is not written down as refused');
  const intent = ops(events())[0];
  assert.equal((await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  const outcome = ops(events()).find(e => e.type === 'op_outcome');
  assert.deepEqual([outcome.intent, outcome.outcome], [intent.seq, 'landed']);
  assert.deepEqual(capturedPayments(dir), await paymentIds(sim.backend));
});

test('a 5xx not found landed is ambiguous: the intent stays open, and a capture that lands later is reconciled on resume', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const unavailable = { ...sim.backend, capturePayment: async () => ({ ok: false, http: 503, error: { code: 'SERVER_ERROR', description: 'unavailable' } }) };
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: unavailable })).status, 'interrupted');
  const [intent] = ops(events());
  assert.deepEqual(ops(events()).map(e => e.type), ['op_intent'], 'a 5xx is not written down as refused');
  await sim.backend.capturePayment({ payment_id: intent.payment_id, amount_paise: intent.amount_paise });
  assert.equal((await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  const settled = ops(events()).find(e => e.type === 'op_outcome' && e.intent === intent.seq);
  assert.equal(settled.outcome, 'reconciled');
  assert.deepEqual(capturedPayments(dir), await paymentIds(sim.backend), 'each payment captured once');
});

test('a resume given a stale copy of the run log writes nothing', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const timeout = { ...sim.backend, capturePayment: async () => { throw new Error('timed out'); } };
  await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: timeout });
  const stale = events();
  const refusing = { ...sim.backend, capturePayment: async () => ({ ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'no' } }) };
  assert.equal((await resume({ controls: NO_CONTROLS, log, events: stale, proposal, backend: refusing })).refusal, 'op_refused');
  const lines = events().length;
  await assert.rejects(resume({ controls: NO_CONTROLS, log, events: stale, proposal, backend: sim.backend }), /not the whole run log/);
  assert.equal(events().length, lines);
  assert.equal(landedWrites(dir).length, 0);
});

test('a stale copy of the run log cannot pass single use', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const stale = events();
  await execute({ controls: NO_CONTROLS, log, events: stale, proposal, backend: sim.backend });
  const writes = landedWrites(dir).length;
  await assert.rejects(execute({ controls: NO_CONTROLS, log, events: stale, proposal, backend: sim.backend }), /not the whole run log/);
  assert.equal(landedWrites(dir).length, writes);
});

test('an order listed twice gets one operation', async t => {
  const dir = fresh(t);
  const { proposal: base } = captureCase();
  const twice = { ...base, effects: base.effects.map(e => ({ ...e, order_ids: [...e.order_ids, e.order_ids[0]] })) };
  const { sim, log, proposal, events } = await approvedRun(dir, { proposal: twice });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  assert.equal(intentsOf(events(), 'capture_payment').length, targets().length);
  assert.equal(intentsOf(events(), 'mark_paid').length, targets().length);
});

// Reopens the crashed run's log and journal, as the restart does, and resumes.
async function resumed(t, dir, before = async () => {}) {
  const { log, events, torn } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  await before(sim.backend);
  const sent = [];
  const backend = { ...sim.backend, capturePayment: async args => { sent.push(args.payment_id); return sim.backend.capturePayment(args); } };
  const result = await resume({ controls: NO_CONTROLS, log, events, proposal: captureCase().proposal, backend, torn: { runLog: torn, journal: sim.torn } });
  return { log, sim, result, sent };
}

const secondCaptureCrash = (when, landed) => async t => {
  const dir = fresh(t);
  await killedAt(dir, 3, when);
  const crashed = readEvents(runLogPath(dir));
  const dangling = crashed.filter(e => e.type === 'op_intent').at(-1);
  assert.equal(dangling.op, 'capture_payment');
  assert.equal(crashed.filter(e => e.type === 'op_outcome').length, 2, 'the first capture and its mark-paid were acknowledged');
  assert.equal(capturedPayments(dir).length, when === 'after' ? 2 : 1);

  const { log, sim, result, sent } = await resumed(t, dir);
  assert.equal(result.status, 'applied');
  // Re-read before sending: a capture that landed is never sent again, not even to be refused as a repeat.
  assert.deepEqual(sent, (await paymentIds(sim.backend)).slice(when === 'after' ? 2 : 1));
  const after = readEvents(runLogPath(dir)).slice(crashed.length);
  assert.equal(after[0].type, 'resume');
  assert.deepEqual(after.find(e => e.type === 'op_outcome'), { ...after.find(e => e.type === 'op_outcome'), intent: dangling.seq, key: dangling.key, outcome: landed });
  assert.equal(intentsOf(after, 'capture_payment').length, targets().length - 2, 'only the captures never announced get intents');
  assert.equal(intentsOf(after, 'mark_paid').length, targets().length - 1, 'and the mark-paids after the first');
  assert.deepEqual(capturedPayments(dir), await paymentIds(sim.backend), 'every payment captured exactly once');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), [], 'no intent is left dangling');
};

test('crash after the second capture lands: resume logs it reconciled under its own intent and repeats nothing', secondCaptureCrash('after', 'reconciled'));
test('crash before the second capture lands: resume logs it landed under its own intent and repeats nothing', secondCaptureCrash('before', 'landed'));

test('resume refuses targets_changed when a target moved that no intent announced', async t => {
  const dir = fresh(t);
  await killedAt(dir, 3, 'after');
  const writes = landedWrites(dir).length;
  const last = targets().at(-1);
  const { log, result } = await resumed(t, dir, async backend => {
    const p = await paymentOf(backend, last);
    await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
  });
  assert.deepEqual(result, { status: 'refused', refusal: 'targets_changed', applied: [] });
  assert.equal(landedWrites(dir).length, writes + 1, 'only the outside capture landed');
  // The refusal still logs the capture that landed before the crash: no intent dangles, though nothing more ran.
  const after = readEvents(runLogPath(dir)).filter(e => e.type === 'op_outcome');
  assert.deepEqual(after.map(e => e.outcome), ['landed', 'landed', 'reconciled']);
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a refused resume closes an announced capture that never landed as not sent', async t => {
  const dir = fresh(t);
  await killedAt(dir, 3, 'before');
  const last = targets().at(-1);
  const { log, result, sent } = await resumed(t, dir, async backend => {
    const p = await paymentOf(backend, last);
    await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
  });
  assert.equal(result.refusal, 'targets_changed');
  assert.deepEqual(sent, []);
  const closed = readEvents(runLogPath(dir)).filter(e => e.type === 'op_outcome').at(-1);
  assert.deepEqual([closed.outcome, closed.error], ['refused', { code: 'not_sent', reason: 'targets_changed' }]);
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});
