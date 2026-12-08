import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { checklist } from '../e1/checklist.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { oracleProposal } from '../e1/grader/grade.mjs';
import { cardinality, closeNotRun, sha256, verifyChain } from '../e1/run-log.mjs';
import { baselineId, runBaseline } from '../e1/session-baseline.mjs';
import { codeInvestigator } from '../e1/session-investigate.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { openSession } from '../e1/session.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { priceProposal } from '../e1/tools/pricing.mjs';
import { sessionView } from '../e1/view.mjs';
import { viewHtml } from '../e1/view-html.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Ticket 28f: the checklist baseline beside a fix proposal, on the session's records at the fix's second.
const rows = loadDaily(), { cases } = JSON.parse(readFileSync(keysPath, 'utf8'));
const fixture = cases.find(({ key }) => key.cause === 'late_authorization');
const watch = { ...SESSION_WATCH, stamp: async () => ({ fixed: 'resolved', reason: null, windows: [] }) };
const of = (events, type) => events.filter(e => e.type === type);
// The always-#670 floor's fix: it differs from any recovery on cause, kind, orders and rupees.
const always670 = { cause: 'plugin_670', cause_note: null, summary: 'Always #670.', evidence_ids: [],
  effects: [{ type: 'update_plugin', order_ids: [], deploy_id: null, template: null }], recheck_at: null, side_findings: [], asks: [] };

async function open(t, { proposal = oracleProposal(fixture.key), baseline = 'checklist' } = {}) {
  const { key, spec } = fixture, world = buildCase({ ...spec, rows });
  const dir = mkdtempSync(join(tmpdir(), 'e1-session-baseline-')), budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  const agent = codeInvestigator({ name: 'agent', policy: async function* () { yield [['propose', proposal]]; }, budget });
  const port = baseline === 'checklist' ? codeInvestigator({ name: 'checklist', policy: checklist, budget }) : baseline;
  let session;
  t.after(() => {
    for (const run of of(session?.events() ?? [], 'run_closed')) {
      const log = session.runLog(run.run_id);
      if (log && !log.closed) closeNotRun(log, 'crashed');
    }
    session?.close();
    budget.close();
    rmSync(dir, { recursive: true, force: true });
  });
  session = openSession({ dir, sessionId: 'merchant', world, start: key.now, lockPath: join(dir, 'batch.lock'), watch,
    investigate: agent, ...(port && { baseline: port }) });
  await session.advance('1h');
  const runText = id => { const path = join(dir, 'runs', `${id}.jsonl`); return existsSync(path) ? readFileSync(path, 'utf8') : null; };
  return { session, dir, world, runText, events: () => session.events() };
}

test('the checklist runs read-only at the fix\'s second, before its notice, and its log ends at its proposal', async t => {
  const { events, dir, world, runText } = await open(t, { proposal: always670 });
  const [closed] = of(events(), 'run_closed'), [line] = of(events(), 'baseline');
  const ready = of(events(), 'notice').find(n => n.template === 'proposal_ready');
  assert.ok(closed.seq < line.seq && line.seq < ready.seq, 'run_closed, then baseline, then the notice');
  assert.equal(line.at, closed.at, 'the same case-clock second');
  assert.deepEqual([line.dip, line.run_id], [closed.dip, closed.run_id]);
  const { run_id, status, head, figures } = line.baseline;
  assert.deepEqual([run_id, status], [baselineId(closed.run_id), 'proposed']);
  const path = join(dir, 'runs', `${run_id}.jsonl`), chain = verifyChain(readFileSync(path, 'utf8'));
  assert.equal(chain.head, head, 'the session binds the log as it ends');
  assert.equal(chain.events.at(-1).type, 'proposal', 'it ends at its proposal');
  for (const type of ['priced_proposal', 'decision', 'op_intent', 'closed']) assert.equal(of(chain.events, type).length, 0, type);
  assert.ok(!existsSync(`${path}.lock`), 'its writer let go');
  // The figures are the read-only price of that proposal, at the same second.
  const proposal = of(chain.events, 'proposal')[0].arguments;
  const sim = openSimulator({ world, journal: join(dir, 'reprice.sim.jsonl'), clock: () => closed.at });
  t.after(() => sim.close());
  assert.deepEqual(figures, { proposal_hash: sha256(canonicalJson(proposal)), ...await priceProposal(proposal, { backend: sim.backend }) });
  assert.equal(proposal.cause, 'late_authorization');
  // The checklist wrote nothing to the world.
  assert.equal(readFileSync(join(dir, 'world.sim.jsonl'), 'utf8').trim().split('\n').length, 1);

  const view = sessionView({ events: events(), runText });
  assert.equal(view.card.baseline.ran, true);
  assert.deepEqual(view.card.baseline.differs.map(d => d.field), ['cause', 'kind', 'orders', 'rupees']);
  assert.ok(view.card.decidable);
  const html = viewHtml(view);
  assert.match(html, /The checklist&#39;s answer|The checklist's answer/);
  assert.match(html, /Cause: this fix Razorpay plugin issue #670; the checklist late payment authorizations/);
  assert.match(html, new RegExp(`recoverable on ${figures.recoverable_orders.length} orders\\.`));
  assert.match(html, /Orders targeted: this fix none; the checklist #/);
});

test('a checklist that agrees with the fix lists no difference', async t => {
  const { events, runText } = await open(t);
  const { card } = sessionView({ events: events(), runText });
  assert.equal(card.baseline.ran, true);
  assert.deepEqual(card.baseline.differs, []);
  assert.match(viewHtml(sessionView({ events: events(), runText })), /It agrees with this fix on cause, action, orders and rupees/);
});

test('a baseline that fails is shown as one that could not run and never blocks the decision', async t => {
  let given = null;
  const broken = Object.assign(async ({ clock, dip, record }) => {
    given = { horizon: clock.horizon, now: clock.now(), dip, gap: record.gap_paise };
    assert.throws(() => clock.advance(1), /past the run's horizon/, 'the baseline clock cannot move');
    throw new Error('checklist exploded');
  }, { claimed: () => false });
  const { session, events, runText } = await open(t, { baseline: broken });
  const [line] = of(events(), 'baseline');
  assert.deepEqual(given, { horizon: line.at, now: line.at, dip: line.dip, gap: of(events(), 'trigger')[0].record.gap_paise });
  assert.deepEqual(line.baseline, { run_id: baselineId(line.run_id), status: 'harness_error', head: null, figures: null });
  const view = sessionView({ events: events(), runText });
  assert.deepEqual(view.card.baseline, { ran: false, text: "The checklist couldn't run: harness error." });
  assert.match(viewHtml(view), /The checklist couldn&#39;t run|The checklist couldn't run/);
  assert.ok(view.card.decidable);
  const ready = of(events(), 'notice').find(n => n.template === 'proposal_ready');
  await session.decideFix({ runId: line.run_id, pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: false });
  assert.equal(of(session.events(), 'fix_finished').length, 1);
});

test('without a baseline port the session writes none and the card shows none', async t => {
  const { events, runText } = await open(t, { baseline: null });
  assert.equal(of(events(), 'baseline').length, 0);
  assert.equal(sessionView({ events: events(), runText }).card.baseline, null);
});

test('the card refuses a baseline its log or figures do not back', async t => {
  const { events, runText } = await open(t, { proposal: always670 });
  const line = of(events(), 'baseline')[0];
  const swap = baseline => events().map(e => (e.seq === line.seq ? { ...e, baseline: { ...e.baseline, ...baseline } } : e));
  const card = (evs, text = runText) => sessionView({ events: evs, runText: text }).card.baseline;
  assert.match(card(swap({ head: 'f'.repeat(64) })).text, /its run log breaks/);
  assert.match(card(swap({ figures: { ...line.baseline.figures, proposal_hash: 'f'.repeat(64) } })).text, /figures are not its proposal/);
  assert.match(card(swap({ figures: { ...line.baseline.figures, kind_of_action: 'no_change' } })).text, /figures are not its proposal/);
  assert.match(card(swap({ figures: null })).text, /^The checklist couldn't run\.$/);
  assert.match(card(swap({ status: 'run_timeout' })).text, /run timeout/);
  assert.match(card(events(), id => (id === line.baseline.run_id ? null : runText(id))).text, /run log breaks at seq 0/);
  // A log that goes on to a decision is no baseline, even with the session's head moved onto it.
  const text = runText(line.baseline.run_id), n = text.split('\n').length - 1;
  const decided = canonicalJson({ approved: true, prev: line.baseline.head, seq: n, type: 'decision' });
  const withDecision = id => (id === line.baseline.run_id ? `${text}${decided}\n` : runText(id));
  assert.match(card(swap({ head: sha256(decided) }), withDecision).text, /not a lone proposal/);
});

test('a baseline an earlier process left behind is bound as it stands, never run again', async t => {
  const { key, spec } = fixture, world = buildCase({ ...spec, rows });
  const dir = mkdtempSync(join(tmpdir(), 'e1-baseline-left-')), budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  const clock = openCaseClock({ world, now: key.now });
  const sim = openSimulator({ world, journal: join(dir, 'world.sim.jsonl'), clock: clock.now });
  t.after(() => { sim.close(); budget.close(); rmSync(dir, { recursive: true, force: true }); });
  const still = { horizon: clock.now(), now: clock.now, advance: () => { throw new Error('the baseline clock never moves'); } };
  let runs = 0;
  const port = codeInvestigator({ name: 'checklist', policy: checklist, budget });
  const counted = Object.assign(async args => { runs += 1; return port(args); }, { claimed: port.claimed });
  const args = { baseline: counted, runId: 'merchant-d1-i1', clock: still, dir, sim, world };
  const first = await runBaseline(args);
  assert.equal(first.status, 'proposed');
  // The process dies before the session writes `baseline`: the reopened session finds the claim and runs nothing.
  const again = await runBaseline(args);
  assert.equal(runs, 1);
  const chain = verifyChain(readFileSync(join(dir, `${first.run_id}.jsonl`), 'utf8'));
  assert.deepEqual(again, { run_id: first.run_id, status: 'crashed', head: chain.head, figures: null });
  assert.deepEqual(cardinality(chain.events), []);
  assert.equal(await runBaseline(args).then(r => r.status), 'crashed', 'a closed attempt is bound as closed');
  assert.equal(clock.now(), key.now);
});

test('a baseline that throws once its log exists closes that log, and a claim check that throws is a baseline too', async t => {
  const { key, spec } = fixture, world = buildCase({ ...spec, rows });
  const dir = mkdtempSync(join(tmpdir(), 'e1-baseline-throws-')), budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  const clock = openCaseClock({ world, now: key.now });
  const sim = openSimulator({ world, journal: join(dir, 'world.sim.jsonl'), clock: clock.now });
  t.after(() => { sim.close(); budget.close(); rmSync(dir, { recursive: true, force: true }); });
  const still = { horizon: clock.now(), now: clock.now, advance: () => { throw new Error('the baseline clock never moves'); } };
  const port = codeInvestigator({ name: 'checklist', policy: checklist, budget });
  // The run leaves its log open under this process's lock, then the port throws.
  const late = Object.assign(async args => { await port(args); throw new Error('after the log'); }, { claimed: port.claimed });
  const out = await runBaseline({ baseline: late, runId: 'merchant-d1-i1', clock: still, dir, sim, world });
  const path = join(dir, `${out.run_id}.jsonl`), chain = verifyChain(readFileSync(path, 'utf8'));
  assert.deepEqual(out, { run_id: baselineId('merchant-d1-i1'), status: 'harness_error', head: chain.head, figures: null });
  assert.equal(chain.events.at(-1).type, 'closed');
  assert.deepEqual(cardinality(chain.events), []);
  assert.ok(!existsSync(`${path}.lock`));
  const unreadable = Object.assign(async () => assert.fail('never runs'), { claimed: () => { throw new Error('ledger busy'); } });
  assert.deepEqual(await runBaseline({ baseline: unreadable, runId: 'merchant-d1-i2', clock: still, dir, sim, world }),
    { run_id: baselineId('merchant-d1-i2'), status: 'harness_error', head: null, figures: null });
});

test('the session refuses a baseline port it could not recover', async () => {
  const { key, spec } = fixture, world = buildCase({ ...spec, rows }), dir = mkdtempSync(join(tmpdir(), 'e1-baseline-port-'));
  try {
    assert.throws(() => openSession({ dir, sessionId: 'merchant', world, start: key.now, lockPath: join(dir, 'batch.lock'), watch,
      investigate: Object.assign(async () => {}, { claimed: () => false }), baseline: async () => {} }), /baseline/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
