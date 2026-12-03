import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { checkApproval, decide, fixedRule, pricedProposal, targetState } from '../e1/approval.mjs';
import { buildCase } from '../e1/case.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { oracleProposal } from '../e1/grader/grade.mjs';
import { POLICY, POLICY_VERSION, policyFlags } from '../e1/policy.mjs';
import { createRunLog, sha256, verifyChain } from '../e1/run-log.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { paymentOf, priceProposal } from '../e1/tools/pricing.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';

// Every figure comes from the committed keys and the worlds rebuilt from their specs, never from a literal.
const rows = loadDaily();
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const cases = committed.cases.map(c => {
  const spec = { ...c.spec, rows };
  delete spec.from;
  return { id: c.id, world: buildCase(spec), key: c.key };
});
const capturing = cases.find(c => c.key.effects.includes('capture_payments') && c.key.recoverable_orders.length > 1);
const hash = value => sha256(canonicalJson(value));

// A run log up to an approved proposal: the header, then what decide() writes, on the oracle proposal for `c`. The
// returned `at` moves the case clock for the check; `edit` changes the priced proposal before it is decided on.
async function approved(t, c = capturing, { by = null, edit = p => p } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-approval-'));
  const at = { now: c.key.now };
  const sim = openSimulator({ world: c.world, journal: join(dir, 'r.sim.jsonl'), clock: () => at.now });
  t.after(() => { sim.close(); rmSync(dir, { recursive: true, force: true }); });
  const header = { run_id: 'r_approval', case_id: 'c_000000000001', world_version: c.key.world_version, world: 'simulated' };
  const path = join(dir, 'r.jsonl'), log = createRunLog(path, header);
  const proposal = oracleProposal(c.key);
  const priced = await edit(await pricedProposal(proposal, { backend: sim.backend }), sim);
  const decision = await decide({ controls: NO_CONTROLS, log, header, priced, backend: sim.backend, stateHash: sim.stateHash, by: by ?? fixedRule(priced) });
  const events = () => verifyChain(readFileSync(path, 'utf8')).events;
  return { sim, log, proposal, priced, decision, events, at };
}

test('the priced proposal holds code\'s figures, and the fixed rule approves it bound to the log', async t => {
  const { sim, proposal, priced, decision, events } = await approved(t);
  const price = await priceProposal(proposal, { backend: sim.backend });
  assert.deepEqual([priced.kind_of_action, priced.recoverable_paise, priced.recoverable_orders],
    [price.kind_of_action, price.recoverable_paise, price.recoverable_orders]);
  assert.equal(priced.recoverable_paise, capturing.key.recoverable_paise);
  assert.equal(priced.policy_version, POLICY_VERSION);
  // Expiry is the earliest capture deadline, which is when Razorpay's auto-refund lands: the key's deadline.
  assert.equal(priced.expiry, capturing.key.deadline);
  const [, pricedEvent, decisionEvent] = events();
  assert.deepEqual([pricedEvent.type, decisionEvent.type], ['priced_proposal', 'decision']);
  const { approval } = decision;
  assert.equal(decisionEvent.approved, true);
  assert.deepEqual([approval.provenance, approval.priced_proposal, approval.log_head], ['fixed_rule', pricedEvent.seq, decisionEvent.prev]);
  assert.equal(approval.proposal_hash, hash(proposal));
  assert.equal(approval.target_state_hash, hash(await targetState(proposal, sim.backend)));
  assert.equal(approval.target_state_hash, priced.target_state_hash);
  assert.equal(approval.world_state_hash, sim.stateHash());
  assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: true, approval: decisionEvent.approval });
});

test('a changed proposal, or a changed priced proposal in the log, refuses execution', async t => {
  const { sim, proposal, events } = await approved(t);
  const dropped = { ...proposal, effects: proposal.effects.map(e => ({ ...e, order_ids: e.order_ids.slice(1) })) };
  assert.deepEqual(await checkApproval({ events: events(), proposal: dropped, backend: sim.backend }), { ok: false, refusal: 'proposal_changed' });
  const doctored = events().map(e => (e.type === 'priced_proposal' ? { ...e, recoverable_paise: e.recoverable_paise + 1 } : e));
  assert.deepEqual(await checkApproval({ events: doctored, proposal, backend: sim.backend }), { ok: false, refusal: 'proposal_changed' });
});

test('a second execution under one approval is approval_used', async t => {
  const { sim, log, proposal, events } = await approved(t);
  assert.equal((await checkApproval({ events: events(), proposal, backend: sim.backend })).ok, true);
  log.append('op_intent', { key: 'op_1' });
  assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: false, refusal: 'approval_used' });
});

test('a targeted record that changes after approval gives targets_changed; the clock alone does not', async t => {
  const { sim, proposal, priced, events, at } = await approved(t);
  // An hour later, nothing touched: still approved, since the target state holds no clock.
  at.now += 3600;
  assert.ok(at.now < priced.expiry);
  assert.equal((await checkApproval({ events: events(), proposal, backend: sim.backend })).ok, true);
  // Someone else captures one targeted payment.
  const payment = await paymentOf(sim.backend, proposal.effects.find(e => e.type === 'capture_payments').order_ids[0]);
  assert.equal((await sim.backend.capturePayment({ payment_id: payment.id, amount_paise: payment.amount_paise })).ok, true);
  assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: false, refusal: 'targets_changed' });
});

test('a yes to figures the world has moved past is a no from code', async t => {
  // Priced, then someone else captures one targeted payment before the yes: the approver saw other figures.
  const edit = async (p, sim) => {
    const payment = await paymentOf(sim.backend, p.proposal.effects.find(e => e.type === 'capture_payments').order_ids[0]);
    assert.equal((await sim.backend.capturePayment({ payment_id: payment.id, amount_paise: payment.amount_paise })).ok, true);
    return p;
  };
  const { sim, proposal, decision, events } = await approved(t, capturing, { edit });
  assert.deepEqual(decision, { approved: false, provenance: 'code', reason: 'targets_changed' });
  assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: false, refusal: 'not_approved' });
  assert.deepEqual(events().map(e => e.type), ['header', 'priced_proposal', 'decision']);
});

test('at its expiry an approval runs nothing', async t => {
  const { sim, proposal, priced, events, at } = await approved(t);
  at.now = priced.expiry;
  assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: false, refusal: 'expired' });
  // Born expired: code says no, whatever the fixed rule would say, and it is never executed.
  const born = await approved(t, capturing, { edit: p => ({ ...p, expiry: p.now }) });
  assert.deepEqual(born.decision, { approved: false, provenance: 'code', reason: 'expired' });
  assert.deepEqual(await checkApproval({ events: born.events(), proposal, backend: born.sim.backend }), { ok: false, refusal: 'not_approved' });
});

test('a rejection is no approval and keeps its reason', async t => {
  const { sim, proposal, decision, events } = await approved(t, capturing,
    { by: { provenance: 'person', approver: 'merchant', approved: false, reason: 'not now' } });
  assert.deepEqual(decision, { approved: false, provenance: 'person', reason: 'not now' });
  assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: false, refusal: 'not_approved' });
});

test('policy: a limit escalates and never refuses; flags compare with the gap and the deadline', () => {
  const limits = POLICY.escalate_above, now = capturing.key.now, far = now + POLICY.deadline_soon_s;
  const base = { captured_paise: limits.captured_paise, orders: limits.orders, notices: limits.notices, recoverable_paise: 0, gap_paise: null, now, expiry: far };
  assert.deepEqual(policyFlags(base), { escalations: [], flags: [] });
  const over = policyFlags({ ...base, captured_paise: limits.captured_paise + 1, orders: limits.orders + 1, notices: limits.notices + 1 });
  assert.deepEqual(over, { escalations: ['captured_paise', 'orders', 'notices'], flags: ['escalation'] });
  const gap = capturing.key.recoverable_paise;
  const atRatio = gap * POLICY.rupees_over_gap_x100 / 100;
  assert.deepEqual(policyFlags({ ...base, gap_paise: gap, recoverable_paise: Math.floor(atRatio) }).flags, []);
  assert.deepEqual(policyFlags({ ...base, gap_paise: gap, recoverable_paise: Math.floor(atRatio) + 1 }).flags, ['rupees_over_gap']);
  assert.deepEqual(policyFlags({ ...base, expiry: far - 1 }).flags, ['deadline_soon']);
  assert.deepEqual(policyFlags({ ...base, expiry: now }).flags, ['deadline_soon', 'born_expired']);
});

test('a person who does not confirm an escalation has not approved it; the fixed rule confirms them all', async t => {
  // A priced proposal over the orders limit, as policyFlags would make it for a larger case.
  const edit = p => ({ ...p, ...policyFlags({ ...p, orders: POLICY.escalate_above.orders + 1, recoverable_paise: p.recoverable_paise }) });
  const person = confirmed => ({ provenance: 'person', approver: 'merchant', approved: true, confirmed });
  const { priced: { escalations } } = await approved(t, capturing, { edit });
  assert.ok(escalations.includes('orders'));
  for (const confirmed of [[], escalations.slice(1)]) {
    const { sim, proposal, decision, events } = await approved(t, capturing, { by: person(confirmed), edit });
    assert.deepEqual(decision, { approved: false, provenance: 'code', reason: 'escalation_unconfirmed' });
    assert.deepEqual(await checkApproval({ events: events(), proposal, backend: sim.backend }), { ok: false, refusal: 'not_approved' });
  }
  for (const by of [person(escalations), null]) {
    const { sim, proposal, events } = await approved(t, capturing, { by, edit });
    assert.equal((await checkApproval({ events: events(), proposal, backend: sim.backend })).ok, true);
  }
});

// Section 5 decision 2: the agent's process cannot reach approval. Walks the static imports of the loop and the
// toolset; neither may load approval.mjs or policy.mjs.
test('nothing the loop or the toolset loads can reach approval', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const seen = new Set();
  const walk = file => {
    if (seen.has(file)) return;
    seen.add(file);
    // Static imports and re-exports, bare imports and dynamic import(), in either quote.
    const specs = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.[^'"]+)\1/g;
    for (const [, , spec] of readFileSync(file, 'utf8').matchAll(specs)) walk(resolve(dirname(file), spec));
  };
  walk(join(root, 'e1/loop.mjs'));
  walk(join(root, 'e1/tools/index.mjs'));
  const reached = [...seen].map(f => relative(root, f).replaceAll('\\', '/'));
  assert.ok(reached.includes('e1/tools/pricing.mjs'), 'the walk follows imports');
  for (const banned of ['e1/approval.mjs', 'e1/policy.mjs']) assert.ok(!reached.includes(banned), banned);
});
