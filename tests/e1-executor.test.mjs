import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { execute, opKey, resume } from '../e1/executor.mjs';
import { cardinality, reopenRunLog } from '../e1/run-log.mjs';
import { paymentOf } from '../e1/tools/pricing.mjs';
import { approvedRun, captureCase, landedWrites, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';

// Ticket 18a: the executor's lost-ack and crash rows of the fault table (section 6 item 11), on captures. Every
// figure comes from the committed development case's key and the run log, never from a literal.
// A test's folder, removed after the closers that `onEnd` adds have run, last added first (node runs after-hooks
// in the order they were added, and an open log or journal must close before its folder goes).
const closers = new WeakMap();
const fresh = t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-exec-'));
  closers.set(t, []);
  t.after(() => { for (const close of closers.get(t).reverse()) close(); rmSync(dir, { recursive: true, force: true }); });
  return dir;
};
const onEnd = (t, close) => closers.get(t).push(close);
const targets = () => [...captureCase().proposal.effects[0].order_ids].sort((a, b) => a - b);
const paymentIds = async backend => { const ids = []; for (const id of targets()) ids.push((await paymentOf(backend, id)).id); return ids; };
const ops = events => events.filter(e => e.type === 'op_intent' || e.type === 'op_outcome');
const outcomes = events => events.filter(e => e.type === 'op_outcome').map(e => [e.key, e.outcome]);
const closeProposed = log => {
  log.append('stamp', { status: 'proposed', landed: 'not_run(proposed)', fixed: 'not_run(proposed)', realised: 'not_run(proposed)' });
  log.close('proposed');
};

test('every capture is announced, sent once in order id order, and its outcome follows its intent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => sim.close());
  const payments = await paymentIds(sim.backend);
  const result = await execute({ log, events: events(), proposal, backend: sim.backend });
  assert.equal(result.status, 'applied');
  const nonce = events().find(e => e.type === 'decision').approval.nonce;
  const keys = payments.map(id => opKey(nonce, 'capture_payment', id));
  // intent, outcome, intent, outcome ...: nothing is sent before its line is on disk, and each answer is logged.
  assert.deepEqual(ops(events()).map(e => [e.type, e.key]), keys.flatMap(k => [['op_intent', k], ['op_outcome', k]]));
  assert.deepEqual(ops(events()).filter(e => e.type === 'op_intent').map(e => e.order_id), targets());
  assert.deepEqual(outcomes(events()), keys.map(k => [k, 'landed']));
  assert.deepEqual(landedWrites(dir), payments.map(payment_id => ({ op: 'capture_payment', payment_id })));
  for (const id of payments) assert.equal((await sim.backend.fetchPayment(id)).body.status, 'captured');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a second execution under the same approval is approval_used and writes nothing', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  await execute({ log, events: events(), proposal, backend: sim.backend });
  const writes = landedWrites(dir).length;
  assert.deepEqual(await execute({ log, events: events(), proposal, backend: sim.backend }), { status: 'refused', refusal: 'approval_used', applied: [] });
  assert.equal(events().at(-1).type, 'guard_catch');
  assert.equal(landedWrites(dir).length, writes);
});

test('every effect is checked before the first write: one that cannot run refuses the whole proposal', async t => {
  const dir = fresh(t);
  const { full } = captureCase();
  const { sim, log, events } = await approvedRun(dir, { proposal: full });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const unbuilt = full.effects.find(e => e.type !== 'capture_payments').type;
  const result = await execute({ log, events: events(), proposal: full, backend: sim.backend });
  assert.equal(result.refusal, 'effect_not_built');
  assert.deepEqual(events().at(-1), { ...events().at(-1), type: 'guard_catch', stage: 'check', effect: unbuilt });
  assert.equal(ops(events()).length, 0);
  assert.equal(landedWrites(dir).length, 0, 'the capture listed before it never ran');
});

test('an order whose payment is already captured needs no operation', async t => {
  const dir = fresh(t);
  const [first] = targets();
  const { sim, log, proposal, events } = await approvedRun(dir, { before: async backend => {
    const p = await paymentOf(backend, first);
    await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
  } });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  assert.equal((await execute({ log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  assert.deepEqual(ops(events()).filter(e => e.type === 'op_intent').map(e => e.order_id), targets().slice(1));
  assert.equal(landedWrites(dir).length, targets().length, 'the earlier capture plus one per remaining target');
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
  const result = await execute({ log, events: events(), proposal, backend });
  assert.equal(result.status, 'partially_applied');
  assert.deepEqual(outcomes(events()).map(([, o]) => o), ['landed', 'refused']);
  assert.equal(result.stopped_at, outcomes(events())[1][0]);
  assert.equal(calls, 2, 'nothing after the refusal is sent');
  assert.equal(landedWrites(dir).length, 1, 'the landed capture stays');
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
  assert.equal((await execute({ log, events: events(), proposal, backend })).status, 'applied');
  assert.deepEqual(outcomes(events()).map(([, o]) => o), targets().map((_, i) => (i === 0 ? 'reconciled' : 'landed')));
  assert.equal(sends, targets().length);
  assert.deepEqual(landedWrites(dir).map(w => w.payment_id), await paymentIds(sim.backend), 'each payment captured once');
});

test('no reply and not found landed leaves the intent open; a resume re-reads it and sends it under that intent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const timeout = { ...sim.backend, capturePayment: async () => { throw new Error('timed out'); } };
  const first = await execute({ log, events: events(), proposal, backend: timeout });
  assert.equal(first.status, 'interrupted');
  assert.deepEqual(ops(events()).map(e => e.type), ['op_intent'], 'an unknown result is not written down as refused');
  const intent = ops(events())[0];
  assert.equal((await resume({ log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  const outcome = ops(events()).find(e => e.type === 'op_outcome');
  assert.deepEqual([outcome.intent, outcome.outcome], [intent.seq, 'landed']);
  assert.deepEqual(landedWrites(dir).map(w => w.payment_id), await paymentIds(sim.backend));
});

test('a 5xx not found landed is ambiguous: the intent stays open, and a capture that lands later is reconciled on resume', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const unavailable = { ...sim.backend, capturePayment: async () => ({ ok: false, http: 503, error: { code: 'SERVER_ERROR', description: 'unavailable' } }) };
  assert.equal((await execute({ log, events: events(), proposal, backend: unavailable })).status, 'interrupted');
  const [intent] = ops(events());
  assert.deepEqual(ops(events()).map(e => e.type), ['op_intent'], 'a 5xx is not written down as refused');
  await sim.backend.capturePayment({ payment_id: intent.payment_id, amount_paise: intent.amount_paise });
  assert.equal((await resume({ log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  const settled = ops(events()).find(e => e.type === 'op_outcome' && e.intent === intent.seq);
  assert.equal(settled.outcome, 'reconciled');
  assert.deepEqual(landedWrites(dir).map(w => w.payment_id), await paymentIds(sim.backend), 'each payment captured once');
});

test('a resume given a stale copy of the run log writes nothing', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const timeout = { ...sim.backend, capturePayment: async () => { throw new Error('timed out'); } };
  await execute({ log, events: events(), proposal, backend: timeout });
  const stale = events();
  const refusing = { ...sim.backend, capturePayment: async () => ({ ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'no' } }) };
  assert.equal((await resume({ log, events: stale, proposal, backend: refusing })).refusal, 'op_refused');
  const lines = events().length;
  await assert.rejects(resume({ log, events: stale, proposal, backend: sim.backend }), /not the whole run log/);
  assert.equal(events().length, lines);
  assert.equal(landedWrites(dir).length, 0);
});

test('a stale copy of the run log cannot pass single use', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const stale = events();
  await execute({ log, events: stale, proposal, backend: sim.backend });
  const writes = landedWrites(dir).length;
  await assert.rejects(execute({ log, events: stale, proposal, backend: sim.backend }), /not the whole run log/);
  assert.equal(landedWrites(dir).length, writes);
});

test('an order listed twice gets one operation', async t => {
  const dir = fresh(t);
  const { proposal: base } = captureCase();
  const twice = { ...base, effects: base.effects.map(e => ({ ...e, order_ids: [...e.order_ids, e.order_ids[0]] })) };
  const { sim, log, proposal, events } = await approvedRun(dir, { proposal: twice });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  assert.equal((await execute({ log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  assert.equal(ops(events()).filter(e => e.type === 'op_intent').length, targets().length);
});

// Runs the child that approves and executes in `dir`, killed at the nth capture, `before` or `after` it lands.
async function killedAt(dir, nth, when) {
  const child = spawn(process.execPath, ['tests/helpers/e1-exec-crash.mjs', dir, String(nth), when], { windowsHide: true });
  let out = '';
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
  child.stdout.on('data', chunk => { out += chunk; if (out.includes('stopped')) child.kill('SIGKILL'); });
  child.stderr.on('data', chunk => { out += chunk; });
  const { code, signal } = await exited;
  assert.equal(signal, 'SIGKILL', `the child was killed, not finished (code ${code}, output ${out})`);
}

// Reopens the crashed run's log and journal, as the restart does, and resumes.
async function resumed(t, dir, before = async () => {}) {
  const { log, events, torn } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  await before(sim.backend);
  const sent = [];
  const backend = { ...sim.backend, capturePayment: async args => { sent.push(args.payment_id); return sim.backend.capturePayment(args); } };
  const result = await resume({ log, events, proposal: captureCase().proposal, backend, torn: { runLog: torn, journal: sim.torn } });
  return { log, sim, result, sent };
}

for (const [when, landed] of [['after', 'reconciled'], ['before', 'landed']]) {
  test(`crash ${when} the second capture lands: resume logs it ${landed} under its own intent and repeats nothing`, async t => {
    const dir = fresh(t);
    await killedAt(dir, 2, when);
    const crashed = readEvents(runLogPath(dir));
    const dangling = crashed.filter(e => e.type === 'op_intent').at(-1);
    assert.equal(crashed.filter(e => e.type === 'op_outcome').length, 1, 'the first capture was acknowledged');
    assert.equal(landedWrites(dir).length, when === 'after' ? 2 : 1);

    const { log, sim, result, sent } = await resumed(t, dir);
    assert.equal(result.status, 'applied');
    // Re-read before sending: a capture that landed is never sent again, not even to be refused as a repeat.
    assert.deepEqual(sent, (await paymentIds(sim.backend)).slice(when === 'after' ? 2 : 1));
    const after = readEvents(runLogPath(dir)).slice(crashed.length);
    assert.equal(after[0].type, 'resume');
    assert.deepEqual(after.find(e => e.type === 'op_outcome'), { ...after.find(e => e.type === 'op_outcome'), intent: dangling.seq, key: dangling.key, outcome: landed });
    assert.equal(after.filter(e => e.type === 'op_intent').length, targets().length - 2, 'only the captures never announced get intents');
    assert.deepEqual(landedWrites(dir).map(w => w.payment_id), await paymentIds(sim.backend), 'every payment captured exactly once');
    closeProposed(log);
    assert.deepEqual(cardinality(readEvents(runLogPath(dir))), [], 'no intent is left dangling');
  });
}

test('resume refuses targets_changed when a target moved that no intent announced', async t => {
  const dir = fresh(t);
  await killedAt(dir, 2, 'after');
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
  assert.deepEqual(after.map(e => e.outcome), ['landed', 'reconciled']);
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a refused resume closes an announced capture that never landed as not sent', async t => {
  const dir = fresh(t);
  await killedAt(dir, 2, 'before');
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
