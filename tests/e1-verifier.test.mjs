import assert from 'node:assert/strict';
import test from 'node:test';
import { META_KEY } from '../e1/backend.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { execute } from '../e1/executor.mjs';
import { cardinality } from '../e1/run-log.mjs';
import { closeVerified, snapshotWorld, verifyLanded } from '../e1/verifier.mjs';
import { approvedRun, captureCase, effectCases, fresh, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';
import { reachedFrom } from './helpers/import-walk.mjs';

// Ticket 19a (section 6 decisions 1-3). Every figure comes from the committed development keys, the run log or the
// snapshot, never from a literal.

// Approves `proposal` on case `c`, lets `between(backend)` act after the approval, snapshots, executes (through
// `wrap(backend)` when given) and verifies. Returns what each step gave.
async function verified(t, { c = captureCase(), proposal = c.full, between = async () => {}, wrap = b => b, controls = NO_CONTROLS, after = async () => {} } = {}) {
  const dir = fresh(t);
  const sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const { log, events } = await approvedRun(dir, { c, proposal, sim });
  await between(sim.backend);
  const before = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  const result = await execute({ controls, log, events: events(), proposal, backend: wrap(sim.backend) });
  await after(sim.backend, events());
  const verification = await verifyLanded({ events: events(), before, backend: sim.backend });
  return { dir, sim, log, events, before, result, verification };
}
const kinds = v => v.mismatch.map(m => m.kind);
const landedIntents = events => {
  const ok = new Set(events.filter(e => e.type === 'op_outcome' && ['landed', 'reconciled'].includes(e.outcome)).map(e => e.intent));
  return events.filter(e => e.type === 'op_intent' && ok.has(e.seq));
};
const orderTargets = events => [...new Set(landedIntents(events).filter(e => e.order_id !== undefined && e.op !== 'notify').map(e => e.order_id))].sort((a, b) => a - b);

for (const c of effectCases()) {
  test(`${c.id}: the oracle proposal, executed, stamps landed verified and every targeted pair resolved`, async t => {
    const { dir, log, events, before, verification } = await verified(t, { c });
    assert.deepEqual(verification.mismatch, []);
    assert.equal(verification.landed, 'verified');
    assert.equal(verification.landed_ops, landedIntents(events()).length);
    assert.deepEqual(verification.resolved, orderTargets(events()));
    // Pre-existing disagreements are tagged, never charged: none is a target, and each was in the snapshot.
    for (const { id } of verification.pre_existing) {
      assert.ok(!verification.resolved.includes(id) && Object.hasOwn(before.orders, id), `order ${id}`);
    }
    closeVerified(log, verification);
    const closed = readEvents(runLogPath(dir));
    assert.deepEqual(cardinality(closed), []);
    assert.deepEqual([closed.at(-2).landed, closed.at(-1).status], ['verified', 'proposed']);
  });
}

test('pre-existing disagreements are tagged and the stamp stays verified', async t => {
  const c = effectCases().find(x => x.key.effects.includes('capture_payments') && x.key.effects.includes('update_plugin'));
  const { verification } = await verified(t, { c });
  assert.ok(verification.pre_existing.length > 0, 'the case has disagreements no operation touches');
  assert.equal(verification.landed, 'verified');
});

test('a write nobody announced is a mismatch, and the run closes verification_mismatch', async t => {
  const c = captureCase(), [first, ...rest] = [...c.proposal.effects[0].order_ids].sort((a, b) => a - b);
  // Execute capture and mark-paid on the first target only; then someone else captures the next one's payment.
  const proposal = { ...c.money, effects: c.money.effects.map(e => ({ ...e, order_ids: [first] })) };
  let stray = null;
  const { dir, log, verification } = await verified(t, { c, proposal, after: async (backend, events) => {
    const snap = await snapshotWorld(backend);
    stray = Object.values(snap.payments).find(p => p.status === 'authorized' && p.order_id === snap.links[rest[0]]);
    assert.ok(stray && !events.some(e => e.payment_id === stray.id), 'an authorized payment outside the proposal');
    assert.equal((await backend.capturePayment({ payment_id: stray.id, amount_paise: stray.amount_paise })).ok, true);
  } });
  assert.deepEqual(verification.mismatch.filter(m => m.id === stray.id), [{ kind: 'changed_untargeted', record: 'payment', id: stray.id }]);
  assert.ok(verification.mismatch.some(m => m.kind === 'new_disagreement' && m.id === rest[0]));
  assert.equal(verification.landed, 'mismatch');
  closeVerified(log, verification);
  const closed = readEvents(runLogPath(dir));
  assert.deepEqual(cardinality(closed), []);
  assert.deepEqual([closed.at(-2).landed, closed.at(-1).status], ['mismatch', 'verification_mismatch']);
});

test("an outcome the backend contradicts is a mismatch: the executor's word is not proof", async t => {
  // The order PUT answers 200 without writing, so the executor logs mark-paid landed.
  const wrap = backend => ({ ...backend, wcUpdateOrder: async id => backend.wcGetOrder(id) });
  const { events, verification } = await verified(t, { c: captureCase(), proposal: captureCase().money, wrap });
  const marks = landedIntents(events()).filter(e => e.op === 'mark_paid');
  assert.ok(marks.length > 0);
  for (const op of marks) {
    assert.ok(verification.mismatch.some(m => m.kind === 'outcome_contradicted' && m.key === op.key && m.reason === 'not_processing'), op.key);
    assert.ok(verification.mismatch.some(m => m.kind === 'unresolved' && m.id === op.order_id), `order ${op.order_id}`);
  }
});

test('a stop between notices sends a subset of the recipients, which is no mismatch', async t => {
  const c = effectCases().find(x => x.key.effects.includes('notify'));
  const targets = c.full.effects.find(e => e.type === 'notify').order_ids;
  assert.ok(targets.length > 1, 'the case notifies more than one order');
  let reads = 0;
  const controls = { read: async () => ({ stop: ++reads > 1, switch: false }) };
  const { result, verification } = await verified(t, { c, controls });
  assert.equal(result.status, 'partially_applied');
  assert.deepEqual([verification.landed, verification.landed_ops, verification.mismatch], ['verified', 1, []]);
});

test('another meta entry written on a mark-paid target is a change its operation did not make', async t => {
  const c = captureCase();
  let target = null;
  const { verification } = await verified(t, { c, proposal: c.money, after: async (backend, events) => {
    target = landedIntents(events).find(e => e.op === 'mark_paid');
    const order = (await backend.wcGetOrder(target.order_id)).body;
    assert.equal((await backend.wcUpdateOrder(order.woo_id, { status: 'processing', transaction_id: order.payment_id,
      meta_data: [{ key: 'other', value: 'unannounced' }] })).ok, true);
  } });
  assert.deepEqual(verification.mismatch, [{ kind: 'changed_unwritten', record: 'order', id: target.order_id }]);
});

test('a world that moved between the approval and the snapshot is a mismatch', async t => {
  // A notice changes the world-state hash and no record the snapshot lists.
  const c = captureCase(), [first] = c.proposal.effects[0].order_ids;
  const between = async backend => assert.equal((await backend.sendNotice({ key: 'stray', order_id: first, template: 'order_confirmed' })).ok, true);
  const { verification } = await verified(t, { c, between });
  assert.deepEqual(kinds(verification), ['world_moved']);
});

test('our key on a second order is a duplicate key', async t => {
  const c = captureCase();
  let other = null;
  const { events, verification } = await verified(t, { c, proposal: c.money, after: async (backend, events) => {
    const mark = landedIntents(events).find(e => e.op === 'mark_paid');
    const snap = await snapshotWorld(backend);
    other = Object.values(snap.orders).find(o => o.status === 'processing' && !events.some(e => e.order_id === o.woo_id));
    assert.equal((await backend.wcUpdateOrder(other.woo_id, { status: 'processing', transaction_id: other.payment_id,
      meta_data: [{ key: META_KEY, value: mark.key }] })).ok, true);
  } });
  const mark = landedIntents(events()).find(e => e.op === 'mark_paid');
  assert.deepEqual(verification.mismatch.filter(m => m.kind === 'duplicate_key'),
    [{ kind: 'duplicate_key', key: mark.key, ids: [mark.order_id, other.woo_id].sort((a, b) => a - b) }]);
});

test('nothing landed is not run, not verified; a snapshot without the world hash throws', async t => {
  const controls = { read: async () => ({ stop: true, switch: false }) };
  const { sim, events, before, result, verification } = await verified(t, { controls });
  assert.equal(result.status, 'stopped');
  assert.equal(verification.landed, 'not_run(nothing_landed)');
  // A snapshot without the simulator's hash is the caller's slip, never a charged world_moved.
  await assert.rejects(verifyLanded({ events: events(), before: { ...before, world_state_hash: null }, backend: sim.backend }), /needs stateHash/);
});

// Section 6 decision 2: the stamp is computed without the answer key, and the verifier cannot lean on the executor's
// own reading or on what the simulator holds behind the interface.
test('the verifier reaches neither the executor, pricing, the answer key, the grader nor the simulator', () => {
  const reached = reachedFrom('e1/verifier.mjs');
  assert.ok(reached.includes('e1/backend.mjs'), 'the walk follows imports');
  const banned = ['e1/executor.mjs', 'e1/tools/pricing.mjs', 'e1/approval.mjs', 'e1/policy.mjs', 'e1/answer-key.mjs', 'e1/development-keys.json',
    'e1/development.mjs', 'e1/simulator.mjs', 'e1/world.mjs', 'e1/store.mjs', 'e1/case.mjs'];
  for (const file of reached) assert.ok(!banned.includes(file) && !file.startsWith('e1/grader/') && !file.startsWith('e1/tools/'), file);
});
