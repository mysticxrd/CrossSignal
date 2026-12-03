import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { META_KEY, execute, opKey, resume } from '../e1/executor.mjs';
import { cardinality, reopenRunLog } from '../e1/run-log.mjs';
import { paymentOf } from '../e1/tools/pricing.mjs';
import { approvedRun, captureCase, capturingCases, fresh, landedWrites, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';

// Ticket 18b: mark-paid is one WooCommerce PUT with our key in the order's meta_data, applied per order after that
// order's capture. Every figure comes from a committed development case's key, the simulator's reads and the run
// log, never from a literal.
const ids = (proposal, type) => [...new Set(proposal.effects.filter(e => e.type === type).flatMap(e => e.order_ids))];
const ownKeys = order => (order.meta_data ?? []).filter(m => m.key === META_KEY).map(m => m.value);
const order = async (backend, id) => (await backend.wcGetOrder(id)).body;
const closeProposed = log => {
  log.append('stamp', { status: 'proposed', landed: 'not_run(proposed)', fixed: 'not_run(proposed)', realised: 'not_run(proposed)' });
  log.close('proposed');
};

// The operations the proposal should make, read from the world before it runs: per order in id order, a capture
// when its payment is authorized, then a mark-paid when the order is not yet processing.
async function expectedOps(backend, proposal) {
  const capture = ids(proposal, 'capture_payments'), mark = ids(proposal, 'mark_orders_paid');
  const want = [];
  for (const id of [...new Set([...capture, ...mark])].sort((a, b) => a - b)) {
    if (capture.includes(id) && (await paymentOf(backend, id)).status === 'authorized') want.push(['capture_payment', id]);
    if (mark.includes(id) && (await order(backend, id)).status !== 'processing') want.push(['mark_paid', id]);
  }
  return want;
}

for (const c of capturingCases()) {
  test(`${c.id}: its oracle's captures and mark-paids each land once, every order captured and then marked paid`, async t => {
    const dir = fresh(t);
    const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: c.money });
    onEnd(t, () => sim.close());
    const want = await expectedOps(sim.backend, proposal);
    assert.ok(want.some(([op]) => op === 'mark_paid'), 'the case marks orders paid');
    assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
    const intents = events().filter(e => e.type === 'op_intent');
    assert.deepEqual(intents.map(e => [e.op, e.order_id]), want);
    assert.deepEqual(events().filter(e => e.type === 'op_outcome').map(e => e.outcome), want.map(() => 'landed'));
    for (const id of ids(proposal, 'mark_orders_paid')) {
      const now = await order(sim.backend, id), payment = await paymentOf(sim.backend, id);
      assert.equal(payment.status, 'captured', `order ${id}'s payment is captured`);
      assert.equal(now.status, 'processing');
      assert.equal(now.payment_id, payment.id, 'the transaction id is the captured payment');
      assert.equal(now.paid_at, c.key.now, 'date_paid is set when it lands');
      const mark = intents.find(e => e.op === 'mark_paid' && e.order_id === id);
      assert.deepEqual(ownKeys(now), mark ? [mark.key] : [], 'our key is in meta_data once');
      if (mark) assert.ok(intents.indexOf(mark) > intents.findIndex(e => e.order_id === id && e.op === 'capture_payment'), 'marked after its capture');
    }
    closeProposed(log);
    assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
  });
}

test('mark-paid on an order whose payment is not captured, and not captured by the proposal, refuses before any write', async t => {
  const dir = fresh(t);
  const [first] = ids(captureCase().proposal, 'capture_payments').sort((a, b) => a - b);
  const markOnly = { ...captureCase().money, effects: [{ type: 'mark_orders_paid', order_ids: [first] }] };
  const { sim, log, proposal, events } = await approvedRun(dir, { proposal: markOnly });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const result = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  assert.equal(result.refusal, 'not_captured');
  assert.deepEqual(events().at(-1), { ...events().at(-1), type: 'guard_catch', order_id: first, payment_status: 'authorized' });
  assert.equal(landedWrites(dir).length, 0);
});

test('an order already processing needs no mark-paid', async t => {
  const dir = fresh(t);
  const [first] = ids(captureCase().money, 'mark_orders_paid').sort((a, b) => a - b);
  const { sim, log, proposal, events } = await approvedRun(dir, { proposal: captureCase().money, before: async backend => {
    const p = await paymentOf(backend, first);
    await backend.capturePayment({ payment_id: p.id, amount_paise: p.amount_paise });
    await backend.wcUpdateOrder(first, { status: 'processing', transaction_id: p.id, meta_data: [] });
  } });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
  assert.ok(!events().some(e => e.type === 'op_intent' && e.order_id === first), 'nothing is announced for it');
  assert.deepEqual(ownKeys(await order(sim.backend, first)), []);
});

test('lost ack, PUT: a mark-paid that landed with its reply lost is found by its key, logged reconciled, never resent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir, { proposal: captureCase().money });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  let puts = 0;
  const backend = { ...sim.backend, wcUpdateOrder: async (...args) => {
    puts += 1;
    const reply = await sim.backend.wcUpdateOrder(...args);
    if (puts === 1) throw new Error('connection reset after sending');
    return reply;
  } };
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend })).status, 'applied');
  const marks = events().filter(e => e.type === 'op_intent' && e.op === 'mark_paid');
  const outcomes = new Map(events().filter(e => e.type === 'op_outcome').map(e => [e.key, e.outcome]));
  assert.deepEqual(marks.map(e => outcomes.get(e.key)), marks.map((_, i) => (i === 0 ? 'reconciled' : 'landed')));
  assert.equal(puts, marks.length, 'each order is sent once');
  assert.deepEqual(ownKeys(await order(sim.backend, marks[0].order_id)), [marks[0].key], 'the key appears once');
  const nonce = events().find(e => e.type === 'decision').approval.nonce;
  assert.equal(marks[0].key, opKey(nonce, 'mark_paid', marks[0].order_id));
});

test('the order update is journalled: a restart shows it, its note is WooCommerce\'s echo, and a repeat keeps one key', async t => {
  const dir = fresh(t);
  const [id] = ids(captureCase().proposal, 'capture_payments').sort((a, b) => a - b);
  const sim = openSim(dir);
  const was = await order(sim.backend, id), payment = await paymentOf(sim.backend, id);
  const put = { status: 'processing', transaction_id: payment.id, meta_data: [{ key: META_KEY, value: 'op_test' }] };
  assert.equal((await sim.backend.wcUpdateOrder(id, put)).http, 200);
  assert.equal((await sim.backend.wcUpdateOrder(id, put)).http, 200, 'WooCommerce has no key of its own: a repeat lands');
  assert.equal((await sim.backend.wcUpdateOrder(id, { ...put, status: 'completed' })).http, 400);
  assert.equal((await sim.backend.wcUpdateOrder(-1, put)).http, 404);
  sim.close();
  const restarted = openSim(dir);
  onEnd(t, () => restarted.close());
  const now = await order(restarted.backend, id);
  assert.deepEqual([now.status, now.payment_id, ownKeys(now)], ['processing', payment.id, ['op_test']]);
  const echoes = (await restarted.backend.wcOrderNotes(id)).body.filter(n => n.note.endsWith('to Processing.'));
  assert.equal(echoes.length, 1, 'only the change of status writes a note');
  assert.notEqual(was.status, 'processing');
  assert.deepEqual(landedWrites(dir), [{ op: 'update_order', order_id: id }, { op: 'update_order', order_id: id }]);
});

test('an order marked paid before its world failure, or in the same second, stays processing with no later notes', async t => {
  const dir = fresh(t);
  const failing = captureCase().world.orders.filter(o => o.failed_at > o.created_at).sort((a, b) => a.failed_at - b.failed_at);
  const [early, tie] = [failing[0], failing.at(-1)];
  let clock = early.created_at;
  const sim = openSim(dir, { clock: () => clock });
  onEnd(t, () => sim.close());
  // One request naming our key twice keeps its last entry, as WooCommerce's meta update does.
  const meta_data = [{ key: META_KEY, value: 'op_first' }, { key: META_KEY, value: 'op_last' }];
  const put = o => sim.backend.wcUpdateOrder(o.woo_id, { status: 'processing', transaction_id: o.payment.id, meta_data });
  assert.equal((await put(early)).http, 200);
  clock = tie.failed_at;
  assert.equal((await put(tie)).http, 200);
  clock = Math.max(early.failed_at, tie.failed_at) + 86400;
  for (const o of [early, tie]) {
    assert.equal((await order(sim.backend, o.woo_id)).status, 'processing', `order ${o.woo_id}`);
    assert.deepEqual(ownKeys(await order(sim.backend, o.woo_id)), ['op_last']);
    const notes = (await sim.backend.wcOrderNotes(o.woo_id)).body;
    assert.equal(notes.at(-1).note.endsWith('to Processing.'), true, 'the echo is the last note');
    assert.equal(notes.filter(n => n.at > (o === early ? early.created_at : tie.failed_at)).length, 0);
  }
});

// Runs the child that approves and executes the money proposal in `dir`, killed once its nth write has landed.
async function killedAfter(dir, nth) {
  const child = spawn(process.execPath, ['tests/helpers/e1-exec-crash.mjs', dir, String(nth), 'after', 'money'], { windowsHide: true });
  let out = '';
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
  child.stdout.on('data', chunk => { out += chunk; if (out.includes('stopped')) child.kill('SIGKILL'); });
  child.stderr.on('data', chunk => { out += chunk; });
  const { code, signal } = await exited;
  assert.equal(signal, 'SIGKILL', `the child was killed, not finished (code ${code}, output ${out})`);
}

test('crash after a mark-paid lands: resume finds its key, logs it reconciled under its intent, and writes each order once', async t => {
  const dir = fresh(t);
  await killedAfter(dir, 2);
  const crashed = readEvents(runLogPath(dir));
  const dangling = crashed.filter(e => e.type === 'op_intent').at(-1);
  assert.equal(dangling.op, 'mark_paid', 'the second write is the first order\'s mark-paid');
  const { log, events, torn } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  const sent = [];
  const backend = { ...sim.backend, wcUpdateOrder: async (id, body) => { sent.push(id); return sim.backend.wcUpdateOrder(id, body); } };
  const result = await resume({ controls: NO_CONTROLS, log, events, proposal: captureCase().money, backend, torn: { runLog: torn, journal: sim.torn } });
  assert.equal(result.status, 'applied');
  const settled = readEvents(runLogPath(dir)).find(e => e.type === 'op_outcome' && e.intent === dangling.seq);
  assert.equal(settled.outcome, 'reconciled');
  assert.ok(!sent.includes(dangling.order_id), 'the landed mark-paid is never sent again');
  const writes = landedWrites(dir);
  assert.equal(new Set(writes.map(w => JSON.stringify(w))).size, writes.length, 'no write lands twice');
  assert.deepEqual(ownKeys(await order(sim.backend, dangling.order_id)), [dangling.key]);
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('crash after a mark-paid, then someone edits that order keeping our key: resume refuses targets_changed and writes nothing', async t => {
  const dir = fresh(t);
  await killedAfter(dir, 2);
  const dangling = readEvents(runLogPath(dir)).filter(e => e.type === 'op_intent').at(-1);
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  // A PUT without our meta entry keeps it, as WooCommerce's does, so only the edit tells the order apart.
  const edit = await sim.backend.wcUpdateOrder(dangling.order_id, { status: 'processing', transaction_id: `${dangling.transaction_id}_edited`, meta_data: [] });
  assert.equal(edit.http, 200);
  assert.deepEqual(ownKeys(await order(sim.backend, dangling.order_id)), [dangling.key], 'our key survives the edit');
  const writes = landedWrites(dir).length;
  const { log, events, torn } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const result = await resume({ controls: NO_CONTROLS, log, events, proposal: captureCase().money, backend: sim.backend, torn: { runLog: torn, journal: sim.torn } });
  assert.deepEqual([result.status, result.refusal], ['refused', 'targets_changed']);
  assert.equal(landedWrites(dir).length, writes, 'nothing is written after the edit');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});
