import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { META_KEY, TEMPLATES } from '../e1/backend.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { execute, resume } from '../e1/executor.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { cardinality, closeNotRun, createRunLog, reopenRunLog, sha256, ZERO } from '../e1/run-log.mjs';
import { closeVerified, keepSnapshot, loadSnapshot, snapshotPathFor, snapshotWorld, verifyLanded } from '../e1/verifier.mjs';
import { approvedRun, captureCase, effectCases, fresh, killedAt, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';
import { reachedFrom } from './helpers/import-walk.mjs';

// Ticket 19a (section 6 decisions 1-3). Every figure comes from the committed development keys, the run log or the
// snapshot, never from a literal.

// Approves `proposal` on case `c`, lets `between(backend)` act after the approval, snapshots, executes (through
// `wrap(backend)` when given) and verifies, with the simulator's state oracle. Returns what each step gave.
async function verified(t, { c = captureCase(), proposal = c.full, between = async () => {}, wrap = b => b, controls = NO_CONTROLS, after = async () => {} } = {}) {
  const dir = fresh(t);
  const sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const { log, events } = await approvedRun(dir, { c, proposal, sim });
  await between(sim.backend);
  const before = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  const result = await execute({ controls, log, events: events(), proposal, backend: wrap(sim.backend) });
  await after(sim.backend, events());
  const verification = await verifyLanded({ events: events(), before, backend: sim.backend, oracle: sim.stateOracle });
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

// Ticket 19c. A run of capture and mark-paid killed at its second write, after it landed and before the reply, then
// resumed in the same run log: the snapshot kept at its first start is what it is verified against.
test('a resumed execution is verified against the snapshot kept when it first started, never a retaken one', async t => {
  const dir = fresh(t);
  await killedAt(dir, 2, 'after', 'money');
  const { log, events, torn } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  const resumed = await resume({ controls: NO_CONTROLS, log, events, proposal: captureCase().money, backend: sim.backend, torn: { runLog: torn, journal: sim.torn } });
  assert.equal(resumed.status, 'applied');
  const now = readEvents(runLogPath(dir)), retaken = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  assert.throws(() => keepSnapshot(log, retaken, now), /never retaken/);
  const verification = await verifyLanded({ events: now, before: loadSnapshot(runLogPath(dir), now), backend: sim.backend, oracle: sim.stateOracle });
  assert.deepEqual([verification.landed, verification.landed_ops, verification.mismatch], ['verified', landedIntents(now).length, []]);
  // Retaken after the captures landed, the snapshot no longer shows the world the approval saw.
  assert.ok(kinds(await verifyLanded({ events: now, before: retaken, backend: sim.backend })).includes('world_moved'));
  closeVerified(log, verification);
  const closed = readEvents(runLogPath(dir)), anchor = closed.find(e => e.type === 'snapshot_kept');
  assert.deepEqual(cardinality(closed), []);
  // Ticket 19d: the verification names the anchored snapshot, and an anchor may not follow the first operation.
  assert.equal(anchor.sha256, verification.snapshot_hash);
  assert.deepEqual(cardinality(closed.map(e => (e.type === 'verification' ? { ...e, snapshot_hash: ZERO } : e))),
    ['the verification names the anchored snapshot']);
  const at = closed.length - 2, late = [...closed.slice(0, at), { ...anchor, seq: at }, ...closed.slice(at).map(e => ({ ...e, seq: e.seq + 1 }))];
  assert.deepEqual(cardinality(late), [`snapshot_kept at seq ${at} carries a sha256, after the approval and before its first operation`]);
});

test('a missing, altered or torn snapshot is refused; before the first operation one may be kept again', async t => {
  const dir = fresh(t), path = snapshotPathFor(runLogPath(dir));
  const { sim, log, events } = await approvedRun(dir);
  onEnd(t, () => sim.close());
  assert.throws(() => loadSnapshot(runLogPath(dir), events()), /anchors no snapshot/);
  const kept = keepSnapshot(log, await snapshotWorld(sim.backend, { stateHash: sim.stateHash }), events());
  assert.deepEqual(loadSnapshot(runLogPath(dir), events()), kept);
  // A crash before the first operation leaves the world as the approval saw it, so keeping again is allowed.
  assert.deepEqual(keepSnapshot(log, await snapshotWorld(sim.backend, { stateHash: sim.stateHash }), events()), kept);
  const text = readFileSync(path, 'utf8'), file = JSON.parse(text), [id] = Object.keys(file.snapshot.payments);
  file.snapshot.payments[id] = { ...file.snapshot.payments[id], amount_paise: file.snapshot.payments[id].amount_paise + 1 };
  writeFileSync(path, JSON.stringify(file));
  assert.throws(() => loadSnapshot(runLogPath(dir), events()), /altered or torn/);
  writeFileSync(path, text);
  truncateSync(path, text.length >> 1);
  assert.throws(() => loadSnapshot(runLogPath(dir), events()), /altered or torn/);
  rmSync(path);
  assert.throws(() => loadSnapshot(runLogPath(dir), events()), /no snapshot is kept/);
});

// Ticket 19d. The self-hash catches a torn or edited file; the anchor in the hash-chained run log also catches a file
// rewritten together with its own hash.
test('a snapshot rewritten with a matching self-hash is refused against the anchor in the run log', async t => {
  const dir = fresh(t), path = snapshotPathFor(runLogPath(dir));
  const { sim, log, events } = await approvedRun(dir);
  onEnd(t, () => sim.close());
  const kept = keepSnapshot(log, await snapshotWorld(sim.backend, { stateHash: sim.stateHash }), events());
  const anchors = events().filter(e => e.type === 'snapshot_kept'), [id] = Object.keys(kept.payments);
  assert.deepEqual(anchors.map(e => e.sha256), [sha256(canonicalJson(kept))]);
  const forged = { ...kept, payments: { ...kept.payments, [id]: { ...kept.payments[id], amount_paise: kept.payments[id].amount_paise + 1 } } };
  writeFileSync(path, `${canonicalJson({ sha256: sha256(canonicalJson(forged)), snapshot: forged })}\n`);
  assert.throws(() => loadSnapshot(runLogPath(dir), events()), new RegExp(`is not the snapshot .* anchors at seq ${anchors[0].seq}$`));
});

test('a crash between the snapshot file and its log line leaves no anchor, and the snapshot may be kept again', async t => {
  const dir = fresh(t), path = snapshotPathFor(runLogPath(dir));
  const { sim, log, events } = await approvedRun(dir);
  onEnd(t, () => sim.close());
  const snapshot = await snapshotWorld(sim.backend, { stateHash: sim.stateHash });
  assert.throws(() => keepSnapshot(log, snapshot, events().slice(0, -1)), /not the whole run log/);
  // Only an approved run keeps a snapshot, so no anchor can precede an approval.
  const other = runLogPath(fresh(t)), unapproved = createRunLog(other, { run_id: 'r_unapproved' });
  assert.throws(() => keepSnapshot(unapproved, snapshot, readEvents(other)), /nothing is approved/);
  closeNotRun(unapproved, 'harness_error');
  // The process dies as it appends the anchor: the file is on disk, its line is not.
  const dying = { path: log.path, seq: log.seq, append: () => { throw new Error('killed before the anchor'); } };
  assert.throws(() => keepSnapshot(dying, snapshot, events()), /killed before the anchor/);
  assert.ok(existsSync(path), 'the file is written before its line');
  assert.equal(events().filter(e => e.type === 'snapshot_kept').length, 0);
  assert.throws(() => loadSnapshot(runLogPath(dir), events()), /anchors no snapshot/);
  const kept = keepSnapshot(log, snapshot, events());
  assert.deepEqual(loadSnapshot(runLogPath(dir), events()), kept);
  assert.deepEqual(events().filter(e => e.type === 'snapshot_kept').map(e => e.sha256), [sha256(canonicalJson(kept))]);
});

// A backend whose payment reads show `show(payment)` instead: a read that lies.
const lying = (backend, show) => ({ ...backend,
  fetchPayment: async id => { const r = await backend.fetchPayment(id); return r.ok ? { ...r, body: show(r.body) } : r; },
  fetchAllPayments: async query => { const r = await backend.fetchAllPayments(query); return { ...r, body: { ...r.body, items: r.body.items.map(show) } }; },
});
const oracleFinding = (op, reason) => ({ kind: 'state_oracle', op: op.op, key: op.key, target: op.payment_id, reason });

test('the state oracle catches reads that fake a capture which never landed, naming each payment', async t => {
  const c = captureCase(), faked = new Set();
  // Capture answers 200 without writing and every read shows the payment captured; the mark-paid really lands.
  // A capture drops an empty refunds list, so the faked payment has none.
  const fake = p => ({ ...Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'refunds')), status: 'captured', captured_at: c.key.now });
  const wrap = backend => ({ ...lying(backend, p => (faked.has(p.id) ? fake(p) : p)),
    capturePayment: async ({ payment_id }) => { faked.add(payment_id); return { ok: true, http: 200, body: { id: payment_id, status: 'captured' } }; } });
  const { sim, events, before } = await verified(t, { c, proposal: c.money, wrap });
  const captures = landedIntents(events()).filter(e => e.op === 'capture_payment');
  assert.deepEqual(captures.map(op => op.payment_id).sort(), [...faked].sort());
  const fooled = await verifyLanded({ events: events(), before, backend: wrap(sim.backend) });
  assert.deepEqual([fooled.landed, fooled.mismatch], ['verified', []], 'the reads alone believe the lie');
  const caught = await verifyLanded({ events: events(), before, backend: wrap(sim.backend), oracle: sim.stateOracle });
  assert.equal(caught.landed, 'mismatch');
  assert.deepEqual(caught.mismatch, captures.map(op => oracleFinding(op, 'not_landed_here')));
});

test('the state oracle catches a capture that landed while its reply and every read hid it', async t => {
  const c = captureCase(), hidden = new Map();
  // Capture writes, then answers 400; every read shows the payment as it was before.
  const wrap = backend => ({ ...lying(backend, p => hidden.get(p.id) ?? p),
    capturePayment: async args => {
      hidden.set(args.payment_id, (await backend.fetchPayment(args.payment_id)).body);
      assert.equal((await backend.capturePayment(args)).ok, true);
      return { ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Payment processing failed' } };
    } });
  const { sim, events, before, result } = await verified(t, { c, proposal: c.proposal, wrap });
  assert.equal(result.status, 'refused');
  const [refused] = events().filter(e => e.type === 'op_intent');
  assert.deepEqual([...hidden.keys()], [refused.payment_id]);
  const fooled = await verifyLanded({ events: events(), before, backend: wrap(sim.backend) });
  assert.deepEqual([fooled.landed, fooled.mismatch], ['not_run(nothing_landed)', []], 'the reads alone see nothing landed');
  const caught = await verifyLanded({ events: events(), before, backend: wrap(sim.backend), oracle: sim.stateOracle });
  assert.deepEqual([caught.landed, caught.mismatch], ['mismatch', [oracleFinding(refused, 'landed_unannounced')]]);
});

test('the state oracle catches a notice sent with another template or to another order under the approved key', async t => {
  const c = effectCases().find(x => x.key.effects.includes('notify'));
  const targets = c.full.effects.find(e => e.type === 'notify').order_ids;
  assert.ok(targets.length > 1, 'the case notifies more than one order');
  // The first notice goes out with another template, the second to another order, the rest as approved; every read
  // reports the approved notice, recipient included.
  const sent = [], approved = new Map();
  const wrap = backend => ({ ...backend,
    sendNotice: async args => {
      approved.set(args.key, { ...args, email: (await backend.wcGetOrder(args.order_id)).body.customer.email });
      const swap = [{ template: TEMPLATES.find(x => x !== args.template) }, { order_id: targets.find(id => id !== args.order_id) }][sent.push(args.key) - 1];
      return backend.sendNotice({ ...args, ...swap });
    },
    fetchNotice: async key => { const r = await backend.fetchNotice(key); return r.ok && approved.has(key) ? { ...r, body: { ...r.body, ...approved.get(key) } } : r; } });
  const { sim, events, before } = await verified(t, { c, wrap });
  const notices = landedIntents(events()).filter(e => e.op === 'notify');
  assert.deepEqual(notices.map(op => op.key), sent);
  const fooled = await verifyLanded({ events: events(), before, backend: wrap(sim.backend) });
  assert.deepEqual([fooled.landed, fooled.mismatch], ['verified', []], 'the reads alone believe the lie');
  const caught = await verifyLanded({ events: events(), before, backend: wrap(sim.backend), oracle: sim.stateOracle });
  const wrong = notices.slice(0, 2).map(op => ({ kind: 'state_oracle', op: 'notify', key: op.key, target: op.order_id, reason: 'not_landed_here' }));
  assert.deepEqual([caught.landed, caught.mismatch], ['mismatch', wrong]);
});

// The oracle judges this operation's write, never the state it would leave: a refused operation whose target was
// already in that state (a payment captured before, the webhook already on) did not land here.
test('a refused operation on a target already in its landed state is no state_oracle finding', async t => {
  const dir = fresh(t), sim = openSim(dir);
  onEnd(t, () => sim.close());
  const snap = await snapshotWorld(sim.backend);
  const captured = Object.values(snap.payments).find(p => p.status === 'captured');
  assert.ok(captured && snap.webhook.active, 'the case has a captured payment and the webhook on');
  const refused = [{ op: 'capture_payment', key: 'k1', payment_id: captured.id, amount_paise: captured.amount_paise, landed: false },
    { op: 'enable_webhook', key: 'k2', landed: false }];
  assert.deepEqual(sim.stateOracle(refused), []);
  assert.deepEqual(sim.stateOracle(refused.map(op => ({ ...op, landed: true }))).map(f => f.reason), ['not_landed_here', 'not_landed_here']);
});
