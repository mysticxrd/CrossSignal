import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { decide as recordDecision } from '../e1/approval.mjs';
import { buildCase } from '../e1/case.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { oracleProposal } from '../e1/grader/grade.mjs';
import { inr } from '../e1/notices.mjs';
import { POLICY } from '../e1/policy.mjs';
import { cardinality, closeNotRun, sha256, verifyChain } from '../e1/run-log.mjs';
import { codeInvestigator } from '../e1/session-investigate.mjs';
import { customerOutbox } from '../e1/session-fix.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { openSession } from '../e1/session.mjs';
import { paymentOf } from '../e1/tools/pricing.mjs';
import { measure } from '../e1/trigger.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

const rows = loadDaily(), { cases } = JSON.parse(readFileSync(keysPath, 'utf8'));
const capture = cases.find(({ key }) => key.cause === 'late_authorization'
  && key.recoverable_paise > POLICY.escalate_above.captured_paise && key.deadline - key.now > POLICY.deadline_soon_s);
const notify = cases.find(({ key }) => key.effects.includes('notify') && key.affected_orders.length >= 2);
const watch = { ...SESSION_WATCH, stamp: async () => ({ fixed: 'resolved', reason: null, windows: [] }) };
const of = (events, type) => events.filter(e => e.type === type);
const hash = value => sha256(canonicalJson(value));
const priceFields = event => Object.fromEntries(Object.entries(event).filter(([key]) => !['type', 'seq', 'prev'].includes(key)));

async function open(t, { fixture = capture, proposal = oracleProposal(fixture.key), beforeRun, controlsFor } = {}) {
  const { key, spec } = fixture, world = buildCase({ ...spec, rows });
  assert.ok(measure(world, key.now).crosses);
  const dir = mkdtempSync(join(tmpdir(), 'e1-session-approval-')), budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  const policy = async function* () { yield [['propose', proposal]]; };
  const code = codeInvestigator({ name: 'approval-test', policy, budget });
  let run, session;
  t.after(() => {
    const log = run && session.runLog(run.runId);
    if (log && !log.closed) closeNotRun(log, 'crashed');
    session?.close();
    budget.close();
    rmSync(dir, { recursive: true, force: true });
  });
  session = openSession({ dir, sessionId: 'merchant', world, start: key.now, lockPath: join(dir, 'batch.lock'), watch, controlsFor,
    investigate: async args => {
      await beforeRun?.(args);
      const out = await code(args);
      run = { runId: args.runId, path: out.runs.at(-1).path };
      return out;
    },
  });
  await session.advance('1h');
  const chain = () => {
    const result = verifyChain(readFileSync(run.path, 'utf8'));
    assert.ok(result.ok);
    return result;
  };
  const notices = () => of(session.events(), 'notice');
  const ready = notices().find(n => n.template === 'proposal_ready');
  const decide = (approved, details = {}) => session.decideFix({ runId: run.runId, pricedHash: ready?.figures.priced_hash,
    approver: 'merchant', approved, ...details });
  return { session, chain, notices, ready, decide, key, world };
}

test('the urgent proposal notice binds the run price, and a rejection touches no world record', async t => {
  const { session, chain, notices, ready, decide, key } = await open(t);
  const pricedEvent = chain().events.at(-1), price = priceFields(pricedEvent);
  assert.equal(pricedEvent.type, 'priced_proposal');
  assert.deepEqual(ready.figures.priced, price);
  assert.equal(ready.figures.priced_hash, hash(price));
  assert.equal(price.recoverable_paise, key.recoverable_paise);
  assert.equal(price.gap_paise, of(session.events(), 'trigger')[0].record.gap_paise);
  assert.deepEqual([ready.urgency, ready.channel, ready.sent, ready.planned], ['urgent', 'simulated_inbox', false, 'whatsapp']);
  assert.ok(ready.text.includes(inr(key.recoverable_paise)));
  assert.match(ready.text, /needs a second confirmation/);
  assert.equal(of(chain().events, 'decision').length, 0);
  await assert.rejects(decide(true, { pricedHash: hash({ ...price, expiry: price.now }) }), /priced proposal changed/);
  await assert.rejects(decide(true, { runId: ready.run_id + '-stale' }), /no longer awaiting/);
  assert.equal(chain().events.at(-1).type, 'priced_proposal');

  const reason = 'Already handled elsewhere.';
  const finished = await decide(false, { reason });
  const { events, head } = chain(), [decision] = of(events, 'decision');
  assert.deepEqual([decision.approved, decision.provenance, decision.reason], [false, 'person', reason]);
  assert.deepEqual(cardinality(events), []);
  assert.equal(finished.run.head, head);
  assert.equal(of(events, 'priced_proposal').length, 1);
  assert.equal(of(events, 'op_intent').length, 0);
  assert.deepEqual(of(session.events(), 'dip_closed').map(e => e.reason), ['rejected']);
  assert.equal(notices().length, 1);
  assert.ok(!JSON.stringify(session.events()).includes(reason));
  await assert.rejects(decide(true), /no longer awaiting/);
});

test('the warning fires once exactly six hours before expiry, and expiry writes a code no', async t => {
  const { session, key, ready, notices, chain, decide, world } = await open(t);
  assert.equal(ready.figures.priced.expiry, key.deadline);
  const warningAt = key.deadline - POLICY.deadline_soon_s;
  assert.notEqual((warningAt - key.now) % 3600, 0, 'fixture exercises an expiry between hours');
  assert.equal((await session.advance('next_event')).to, warningAt);
  assert.deepEqual(notices().map(e => [e.template, e.at, e.urgency]),
    [['proposal_ready', key.now, 'urgent'], ['expiry_soon', warningAt, 'urgent']]);
  await session.advance('1h');
  assert.equal((await session.advance('next_event')).to, key.deadline);
  assert.deepEqual(notices().map(e => e.template), ['proposal_ready', 'expiry_soon', 'expired']);
  assert.equal(notices().at(-1).urgency, 'urgent');
  assert.equal(of(session.events(), 'dip_closed')[0].reason, 'expired');
  const [decision] = of(chain().events, 'decision');
  assert.deepEqual([decision.approved, decision.provenance, decision.reason], [false, 'code', 'expired']);
  assert.equal(of(chain().events, 'op_intent').length, 0);
  await assert.rejects(decide(true), /no longer awaiting/);
  let rearmAt = key.now + Math.ceil((key.deadline - key.now) / 3600) * 3600;
  while (!measure(world, rearmAt).rearmed) rearmAt += 3600;
  assert.equal((await session.advance('next_event')).to, rearmAt);
  assert.equal(of(session.events(), 'dip_rearmed')[0].at, rearmAt);
});

test('a proposal priced under six hours before expiry skips the warning', async t => {
  const { session, key, notices } = await open(t, { beforeRun: ({ clock }) =>
    clock.advance(capture.key.deadline - POLICY.deadline_soon_s / 2 - clock.now()) });
  assert.deepEqual(notices().map(e => e.template), ['proposal_ready']);
  assert.equal((await session.advance('next_event')).to, key.deadline);
  assert.deepEqual(notices().map(e => e.template), ['proposal_ready', 'expired']);
});

test('a born-expired proposal closes immediately with only an urgent expiry notice', async t => {
  const { session, notices, chain, key } = await open(t, { beforeRun: async ({ clock, sim }) => {
    // The backend reports a shorter capture window than the test world's existing payment records.
    const payment = await paymentOf(sim.backend, capture.key.recoverable_orders[0]);
    const settings = (await sim.backend.fetchCaptureSettings()).body;
    const minutes = Math.floor((clock.now() - payment.created_at) / 60);
    sim.backend = { ...sim.backend, fetchCaptureSettings: async () => ({ ok: true, body: { ...settings, manual_capture_timeout_minutes: minutes } }) };
  } });
  assert.deepEqual(notices().map(e => [e.template, e.at, e.urgency]), [['expired', key.now, 'urgent']]);
  assert.equal(of(session.events(), 'dip_closed')[0].reason, 'expired');
  const { events } = chain();
  assert.deepEqual(cardinality(events), []);
  assert.ok(of(events, 'priced_proposal')[0].flags.includes('born_expired'));
  assert.deepEqual(of(events, 'decision').map(e => [e.approved, e.provenance, e.reason]), [[false, 'code', 'expired']]);
  assert.equal(of(events, 'op_intent').length, 0);
});

test('a yes without a required second confirmation closes the dip as a failure', async t => {
  const { session, ready, notices, decide, chain } = await open(t);
  assert.ok(ready.figures.priced.escalations.includes('captured_paise'));
  await decide(true);
  assert.deepEqual(notices().map(e => e.template), ['proposal_ready', 'failed']);
  assert.equal(notices().at(-1).figures.reason, 'escalation_unconfirmed');
  assert.equal(of(session.events(), 'dip_closed')[0].reason, 'failed');
  assert.equal(of(chain().events, 'op_intent').length, 0);
});

test('a confirmed yes applies the fix once and starts the watch with no completion notice', async t => {
  const { session, key, ready, notices, decide, chain } = await open(t);
  const confirmed = ready.figures.priced.escalations;
  const approval = decide(true, { confirmed });
  await assert.rejects(decide(true, { confirmed }), /action is in progress/);
  await assert.rejects(session.advance('1h'), /action is in progress/);
  const finished = await approval;
  const { events, head } = chain(), [decision] = of(events, 'decision');
  assert.deepEqual([finished.execution, finished.landed, finished.run.head], ['applied', 'verified', head]);
  assert.deepEqual(cardinality(events), []);
  assert.deepEqual([decision.approval.provenance, decision.approval.confirmed_escalations, decision.approval.priced_hash],
    ['person', confirmed.toSorted(), ready.figures.priced_hash]);
  assert.deepEqual(of(events, 'op_intent').filter(e => e.op === 'capture_payment').map(e => e.order_id).sort((a, b) => a - b),
    key.recoverable_orders.toSorted((a, b) => a - b));
  assert.deepEqual(notices().map(e => e.template), ['proposal_ready']);
  assert.equal(of(session.events(), 'watch_started')[0].from, finished.at);
  await session.advance('next_event');
  assert.equal(of(session.events(), 'dip_closed')[0].reason, 'watch');
});

test('partial execution and verification mismatch are urgent and both start the watch', async t => {
  const proposal = oracleProposal(notify.key), [effect] = proposal.effects;
  effect.order_ids = effect.order_ids.slice(0, 2);
  for (const mismatch of [false, true]) {
    let reads = 0;
    const controlsFor = () => ({ read: async () => ({ switch: false, stop: !mismatch && ++reads > 2 }) });
    const beforeRun = ({ sim }) => {
      if (mismatch) sim.backend = { ...sim.backend, sendNotice: async () => ({ ok: true, http: 200 }) };
    };
    const { session, notices, decide, chain } = await open(t, { fixture: notify, proposal, controlsFor, beforeRun });
    const finished = await decide(true);
    const { events } = chain();
    assert.deepEqual(cardinality(events), []);
    assert.deepEqual([finished.execution, finished.landed], mismatch ? ['applied', 'mismatch'] : ['partially_applied', 'verified']);
    const [first] = effect.order_ids.toSorted((a, b) => a - b);
    assert.deepEqual(session.customerOutbox().map(e => e.recipient), mismatch ? [] : [`customer of order #${first}`]);
    assert.deepEqual(notices().map(e => [e.template, e.urgency]), [['proposal_ready', 'urgent'], ['unlanded', 'urgent']]);
    assert.equal(of(session.events(), 'watch_started')[0].from, finished.at);
    await session.advance('next_event');
    assert.equal(of(session.events(), 'dip_closed')[0].reason, 'watch');
  }
});

test('the customer outbox exposes only masked, landed updates at the session cursor', async t => {
  const proposal = oracleProposal(notify.key), [effect] = proposal.effects;
  const [orderId] = effect.order_ids;
  effect.order_ids = [orderId];
  const { session, notices, decide } = await open(t, { fixture: notify, proposal });
  assert.deepEqual(session.customerOutbox(), []);
  const finished = await decide(true);
  assert.deepEqual(session.customerOutbox(finished.seq - 1), []);
  assert.deepEqual(session.customerOutbox(finished.seq), [{
    recipient: `customer of order #${orderId}`, template: effect.template, channel: 'simulated_outbox', sent: false,
  }]);
  assert.deepEqual(notices().map(e => e.template), ['proposal_ready']);
});

test('a second decision cannot reuse a price read before the first decision finished', async t => {
  let backend;
  const { session, ready, chain } = await open(t, { beforeRun: ({ sim }) => { backend = sim.backend; } });
  const { events } = chain(), pricedEvent = events.at(-1);
  const log = session.runLog(ready.run_id), by = { approved: false, provenance: 'person' };
  const args = { log, by, backend, header: events[0], priced: priceFields(pricedEvent), pricedEvent, controls: NO_CONTROLS };
  const [first, second] = await Promise.allSettled([recordDecision(args), recordDecision(args)]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(second.status, 'rejected');
  assert.match(second.reason.message, /price is not the current run-log entry/);
  assert.equal(of(chain().events, 'decision').length, 1);
});

test('a lost operation reply leaves a valid crashed run and an urgent notice', async t => {
  const proposal = oracleProposal(notify.key), [effect] = proposal.effects;
  effect.order_ids = effect.order_ids.toSorted((a, b) => a - b).slice(0, 2);
  const [first, second] = effect.order_ids;
  const beforeRun = ({ sim }) => {
    const original = sim.backend;
    sim.backend = { ...original, sendNotice: args => args.order_id === second
      ? { ok: false, http: 503 } : original.sendNotice(args) };
  };
  const { session, chain, notices, decide } = await open(t, { fixture: notify, proposal, beforeRun });
  const finished = await decide(true);
  const { events, head } = chain();
  assert.deepEqual(cardinality(events), []);
  assert.deepEqual([finished.run.status, finished.run.head, finished.execution, finished.landed],
    ['crashed', head, 'interrupted', 'not_run(crashed)']);
  assert.deepEqual(of(events, 'op_intent').map(e => e.order_id), [first, second]);
  assert.deepEqual(of(events, 'op_outcome').map(e => e.outcome), ['landed']);
  assert.deepEqual(session.customerOutbox().map(e => e.recipient), [`customer of order #${first}`]);
  assert.deepEqual(notices().map(e => [e.template, e.urgency]), [['proposal_ready', 'urgent'], ['unlanded', 'urgent']]);
  assert.equal(of(session.events(), 'watch_started')[0].from, finished.at);
});

test('an error before recording a decision closes the dip with the failure notice', async t => {
  const controlsFor = () => { throw new Error('controls could not open'); };
  const { session, chain, notices, decide } = await open(t, { controlsFor });
  const finished = await decide(true);
  assert.deepEqual([finished.approved, finished.provenance, finished.reason], [false, 'code', 'fix_check_failed']);
  assert.deepEqual(cardinality(chain().events), []);
  assert.equal(of(chain().events, 'op_intent').length, 0);
  assert.equal(of(session.events(), 'dip_closed')[0].reason, 'failed');
  assert.equal(notices().at(-1).template, 'failed');
});

test('outbox replay refuses an altered earlier operation even when the final line is unchanged', async t => {
  const proposal = oracleProposal(notify.key), [effect] = proposal.effects;
  const [orderId, otherId] = effect.order_ids;
  effect.order_ids = [orderId];
  const { session, chain, decide } = await open(t, { fixture: notify, proposal });
  await decide(true);
  const { events } = chain();
  const runText = rows => `${rows.map(canonicalJson).join('\n')}\n`;
  assert.deepEqual(customerOutbox(session.events(), () => runText(events)), session.customerOutbox());
  const altered = events.map(e => e.type === 'op_intent' ? { ...e, order_id: otherId } : e);
  assert.throws(() => customerOutbox(session.events(), () => runText(altered)), /outbox run does not match/);
});
