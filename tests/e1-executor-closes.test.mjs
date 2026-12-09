import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { execute, opKey, resume } from '../e1/executor.mjs';
import { cardinality, reopenRunLog } from '../e1/run-log.mjs';
import { paymentOf } from '../e1/tools/pricing.mjs';
import { approvedRun, captureCase, fresh, killedAt, landedWrites, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';

// Ticket 18e: the executor closes every intent it opens. Every way out of an execution but an unknown result leaves
// no intent without an outcome, and the line that says why it stopped is written before the closures, so a crash
// between them cannot change the reason the next resume gives. Every figure comes from a committed development
// case's key and the run log, never from a literal.
const closeProposed = log => {
  log.append('stamp', { status: 'proposed', landed: 'not_run(proposed)', fixed: 'not_run(proposed)', realised: 'not_run(proposed)' });
  log.close('proposed');
};
const outcomeOf = (events, intent) => events.find(e => e.type === 'op_outcome' && e.intent === intent.seq);
const refusing = backend => ({ ...backend,
  capturePayment: async () => ({ ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Another payment operation is in progress' } }) });
// A log that dies after `n` more lines: the next append throws before it reaches the disk, as a crash between two
// lines would leave it.
const crashingAfter = (log, n) => {
  let lines = 0;
  return { get seq() { return log.seq; }, append: (type, fields) => {
    lines += 1;
    if (lines > n) throw new Error('crashed between two lines');
    return log.append(type, fields);
  } };
};
const halt = which => ({ read: async () => ({ stop: which === 'stop', switch: which === 'switch' }) });

// An approved capture and mark-paid run whose log holds an open intent the plan never makes: a mark-paid on one of the
// case's mark-paid targets that this proposal leaves out, as an earlier attempt that crashed after announcing it would
// leave it. No current path writes one (a resume plans the same keys); a log from an earlier executor, or a hand
// repair, can.
async function withStray(t) {
  const dir = fresh(t);
  const c = captureCase();
  const [order_id, ...rest] = c.money.effects.find(e => e.type === 'mark_orders_paid').order_ids;
  const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: { ...c.money, effects: c.money.effects.map(e => ({ ...e, order_ids: rest })) } });
  onEnd(t, () => sim.close());
  const { nonce } = events().find(e => e.type === 'decision').approval;
  const stray = log.append('op_intent', { key: opKey(nonce, 'mark_paid', order_id), op: 'mark_paid', effect: 'mark_orders_paid', order_id,
    transaction_id: (await paymentOf(sim.backend, order_id)).id, before: (await sim.backend.wcGetOrder(order_id)).body });
  return { dir, c, sim, log, proposal, events, stray: events().find(e => e.seq === stray.seq) };
}

test('a resume that finishes closes an open intent the plan no longer makes, as never sent', async t => {
  const { dir, sim, log, proposal, events, stray } = await withStray(t);
  const result = await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.equal(result.status, 'applied');
  assert.equal(result.applied.length, 2 * proposal.effects[0].order_ids.length, 'a capture and a mark-paid per order');
  const closed = outcomeOf(events(), stray);
  assert.deepEqual([closed?.outcome, closed?.error], ['refused', { code: 'not_sent', reason: 'not_planned' }]);
  assert.equal(landedWrites(dir).filter(w => w.order_id === stray.order_id).length, 0, 'the stray mark-paid was never sent');
  // A crash after the run finished, before the verification: the next resume finds it applied, not refused.
  const writes = landedWrites(dir).length;
  const again = await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.deepEqual([again.status, again.applied], ['applied', result.applied.map(a => ({ ...a, outcome: 'landed' }))]);
  assert.equal(landedWrites(dir).length, writes, 'nothing is sent again');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a resume whose operation is refused closes the open intents still unsent, after the refusal', async t => {
  const { dir, sim, log, proposal, events, stray } = await withStray(t);
  const result = await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: refusing(sim.backend) });
  assert.deepEqual([result.status, result.refusal], ['refused', 'op_refused']);
  const refused = events().find(e => e.type === 'op_outcome' && e.key === result.stopped_at);
  const closed = outcomeOf(events(), stray);
  assert.deepEqual([closed?.outcome, closed?.error], ['refused', { code: 'not_sent', reason: 'op_refused' }]);
  assert.ok(refused.seq < closed.seq, 'the refused operation\'s own outcome comes first');
  assert.equal(landedWrites(dir).length, 0);
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

// Reopens the run a child left crashed, as the restart does.
function reopened(t, dir) {
  const { log, events } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  return { log, sim, events: () => readEvents(runLogPath(dir)), first: events };
}

test('a crash between a stop and the closures it writes still resumes as stopped', async t => {
  const dir = fresh(t);
  await killedAt(dir, 1, 'before');
  const { log, sim, events } = reopened(t, dir);
  const proposal = captureCase().proposal;
  // `resume`, then the line that says why: the crash takes the line after it.
  await assert.rejects(resume({ controls: halt('stop'), log: crashingAfter(log, 2), events: events(), proposal, backend: sim.backend }), /crashed/);
  assert.equal(events().filter(e => e.type === 'stop').length, 1, 'the stop reached the log before the crash');
  const again = await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.deepEqual(again, { status: 'refused', refusal: 'stopped', applied: [] });
  assert.equal(landedWrites(dir).length, 0);
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test("a crash between a refused resume's reason and its closures still refuses for that reason, though the cause has passed", async t => {
  const dir = fresh(t);
  await killedAt(dir, 1, 'before');
  const { log, sim, events } = reopened(t, dir);
  const proposal = captureCase().proposal;
  // The first resume reads the clock at the approval's expiry, so it refuses; the second reads it as it really is.
  const { expiry } = events().find(e => e.type === 'decision').approval;
  const late = { ...sim.backend, now: async () => expiry };
  await assert.rejects(resume({ controls: NO_CONTROLS, log: crashingAfter(log, 2), events: events(), proposal, backend: late }), /crashed/);
  const reason = events().find(e => e.type === 'guard_catch')?.refusal;
  assert.ok(reason, 'the refusal reached the log before the crash');
  const intent = events().find(e => e.type === 'op_intent');
  assert.equal(outcomeOf(events(), intent), undefined, 'the crash took the closure');
  const again = await resume({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.deepEqual(again, { status: 'refused', refusal: reason, applied: [] });
  assert.deepEqual(outcomeOf(events(), intent)?.error, { code: 'not_sent', reason });
  assert.equal(landedWrites(dir).length, 0, 'going on needs a fresh approval');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a plan with nothing to send still reads the controls and checks it holds the whole run log', async t => {
  const dir = fresh(t);
  const c = captureCase();
  const ids = c.proposal.effects[0].order_ids;
  // Every payment the proposal captures is captured, and its order marked paid, before it is priced, so the plan has
  // nothing to send.
  const before = async backend => {
    for (const id of ids) {
      const p = await paymentOf(backend, id);
      if (p.status === 'authorized') await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
      await backend.wcUpdateOrder(id, { status: 'processing', transaction_id: p.id, meta_data: [] });
    }
  };
  const { sim, log, proposal, events } = await approvedRun(dir, { c, before });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const writes = landedWrites(dir).length;
  const stale = events();
  // A second execution started on the same copy of the log waits in its controls read until the first has ended.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const second = execute({ controls: { read: async () => { await gate; return { stop: false, switch: false }; } }, log, events: stale, proposal, backend: sim.backend });
  const first = await execute({ controls: halt('switch'), log, events: stale, proposal, backend: sim.backend });
  release();
  assert.deepEqual([first.status, first.halt, first.applied], ['stopped', 'switch', []]);
  const stop = events().at(-1);
  assert.deepEqual([stop.type, stop.by, stop.before, stop.applied], ['stop', 'switch', null, 0]);
  await assert.rejects(second, /not the whole run log/);
  assert.equal(landedWrites(dir).length, writes, 'nothing was sent');
});

test('two executions started together on the same copy of the log: one runs, the other writes nothing', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const stale = events();
  const both = await Promise.allSettled([1, 2].map(() => execute({ controls: NO_CONTROLS, log, events: stale, proposal, backend: sim.backend })));
  assert.deepEqual(both.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.match(String(both.find(r => r.status === 'rejected').reason), /not the whole run log/);
  const intents = events().filter(e => e.type === 'op_intent');
  assert.equal(new Set(intents.map(e => e.key)).size, intents.length, 'each operation is announced once');
  assert.equal(landedWrites(dir).length, intents.length, 'each operation is sent once');
});
