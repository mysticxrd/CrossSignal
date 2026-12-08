// Ticket 28a: the merchant's view is a pure function of the session log and the run logs it names, up to a cursor.
// Sessions here run on development cases through the real runner with a code policy (the oracle's proposal), so
// every figure is checked against the record it comes from, never a literal.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { CODE_KEY, codeCard, codeProvider } from '../e1/code-provider.mjs';
import { oracleProposal, seenRefs } from '../e1/grader/grade.mjs';
import { notRuledOut, readTools } from '../e1/lookalikes.mjs';
import { LOOP_CAPS, countCalls } from '../e1/loop.mjs';
import { WHY, inbox, inr } from '../e1/notices.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { POLICY } from '../e1/policy.mjs';
import { closeNotRun, createRunLog, sha256, verifyChain } from '../e1/run-log.mjs';
import { Admission, restartId, runCase } from '../e1/run.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { openSession } from '../e1/session.mjs';
import { ist } from '../e1/tools/core.mjs';
import { triggerRecord } from '../e1/trigger.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { viewHtml } from '../e1/view-html.mjs';
import { cardOf, repeatOf } from '../e1/view-card.mjs';
import { runAt, sessionView } from '../e1/view.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

const rows = loadDaily(), { cases } = JSON.parse(readFileSync(keysPath, 'utf8'));
const notifyCase = cases.find(({ key }) => key.effects.includes('notify') && key.affected_orders.length >= 2);
const captureCase = cases.find(({ key }) => key.cause === 'late_authorization' && key.effects.includes('mark_orders_paid')
  && key.deadline - key.now > POLICY.deadline_soon_s);
const watch = { ...SESSION_WATCH, stamp: async () => ({ fixed: 'resolved', reason: null, windows: [] }) };
const CANARY = 'CANARY-model-text-7f3a';

// A code-policy investigator through the same runner as codeInvestigator, whose replies also carry text a model
// would write (`content` and reasoning) beside the calls, so a test can see that text never reaches the view.
function chattyInvestigator(policy, budget) {
  const card = codeCard('view-test'), admission = new Admission(budget, { runMicros: 0, provider: card.provider });
  return ({ runId, clock, dir, sim, world, restart }) => runCase({
    admission, dir, runId, restart, header: { world: 'simulated', world_version: world.version.id },
    open: () => {
      const { fetchImpl } = codeProvider(card, policy);
      const chatty = async (url, init) => {
        const body = await (await fetchImpl(url, init)).json();
        Object.assign(body.choices[0].message, { content: `${CANARY} <b>thinking</b>`, reasoning_content: CANARY });
        return new Response(JSON.stringify(body), { status: 200 });
      };
      return { toolset: TOOLSET, clock, backend: sim.backend, stateHash: sim.stateHash, system: 'view test',
        trigger: { alert: 'store_revenue_dip', now: ist(clock.now()) }, fetchImpl: chatty };
    },
    card, key: CODE_KEY, caps: LOOP_CAPS, providerWait: async () => {},
  });
}

async function open(t, fixture = notifyCase, { controlsFor, sessionWatch = watch } = {}) {
  const { key, spec } = fixture, world = buildCase({ ...spec, rows });
  const dir = mkdtempSync(join(tmpdir(), 'e1-view-')), budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  // The second turn calls a tool the toolset doesn't have, named by the canary: a name is model text too. The proposal
  // also cites the order it read, so its records are both read and not read.
  const oracle = oracleProposal(key), cited = { ...oracle, evidence_ids: [...oracle.evidence_ids, `order:${key.affected_orders[0]}`] };
  const policy = async function* () {
    yield [['wc_get_order', { order_id: key.affected_orders[0] }]]; yield [[CANARY, {}]]; yield [['propose', cited]];
  };
  let session, runId;
  t.after(() => {
    const log = runId && session.runLog(runId);
    if (log && !log.closed) closeNotRun(log, 'crashed');
    session?.close(); budget.close(); rmSync(dir, { recursive: true, force: true });
  });
  const investigate = chattyInvestigator(policy, budget);
  session = openSession({ dir, sessionId: 'merchant', world, start: key.now, lockPath: join(dir, 'batch.lock'), watch: sessionWatch, controlsFor,
    investigate: async args => { runId = args.runId; return investigate(args); } });
  await session.advance('1h');
  const runPath = id => join(dir, 'runs', `${id}.jsonl`);
  const runText = id => existsSync(runPath(id)) ? readFileSync(runPath(id), 'utf8') : null;
  return { session, runText, runPath, runId: () => runId };
}

const views = (events, runText) => events.map(e => [e.seq, sessionView({ events, runText, cursor: e.seq })]);

test('every figure on the view is its record\'s field, and the outbox is the session\'s', async t => {
  const { session, runText, runId } = await open(t);
  const events = session.events(), trigger = events.find(e => e.type === 'trigger').record;
  const ready = events.find(e => e.type === 'notice' && e.template === 'proposal_ready');
  let view = sessionView({ events, runText });
  assert.deepEqual(view.dip.figures, { dip_from: trigger.dip_window.from, dip_to: trigger.dip_window.to,
    dip_revenue_paise: trigger.dip_revenue_paise, comparison_revenue_paise: trigger.comparison_revenue_paise, gap_pct: trigger.gap_pct });
  assert.equal(view.dip.gap_paise, trigger.gap_paise);
  assert.deepEqual([view.dip.state, view.dip.until], ['awaiting_decision', ready.figures.priced.expiry]);
  assert.equal(view.clock.case_at, session.now());
  assert.deepEqual(view.inbox, inbox(events));
  const run = verifyChain(runText(runId())).events;
  const known = new Set(TOOLSET.definitions.map(d => d.name)), ran = new Map(run.filter(e => e.type === 'call_outcome').map(e => [e.intent, e.ran]));
  assert.deepEqual(view.progress.tools, run.filter(e => e.type === 'call_intent')
    .map(e => ({ tool: known.has(e.tool) ? e.tool : 'unknown tool', ran: ran.get(e.seq) })));
  assert.deepEqual([view.progress.calls, view.progress.calls_left], [countCalls(run), LOOP_CAPS.calls - countCalls(run)]);
  assert.deepEqual(view.progress.tools.map(c => c.tool), ['wc_get_order', 'unknown tool', 'propose']);
  const html = viewHtml(view);
  for (const paise of [trigger.dip_revenue_paise, trigger.comparison_revenue_paise]) assert.ok(html.includes(inr(paise)));
  assert.ok(html.includes(ready.text.split('\n')[0].replaceAll("'", '&#39;')));

  await session.decideFix({ runId: runId(), pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: true,
    confirmed: ready.figures.priced.escalations });
  view = sessionView({ events: session.events(), runText });
  assert.equal(view.outbox.error, null);
  assert.deepEqual(view.outbox.items, session.customerOutbox());
  assert.ok(view.outbox.items.length > 0);
  for (const item of view.outbox.items) assert.ok(viewHtml(view).includes(item.recipient));

  // A forged run log, a valid chain of its own as long as the session's binding, is caught by the head it names.
  const finished = session.events().find(e => e.type === 'fix_finished').run;
  const forgeDir = mkdtempSync(join(tmpdir(), 'e1-view-forged-')), forged = join(forgeDir, `${runId()}.jsonl`);
  t.after(() => rmSync(forgeDir, { recursive: true, force: true }));
  const log = createRunLog(forged, { run_id: runId() });
  while (log.seq < finished.seq) log.append('call_intent', { turn: 1, tool: 'wc_list_orders', args: {} });
  log.close('proposed');
  const caught = sessionView({ events: session.events(), runText: id => id === runId() ? readFileSync(forged, 'utf8') : runText(id) });
  assert.deepEqual([caught.progress.tools, caught.progress.broken?.seq], [[], finished.seq]);
  assert.notEqual(caught.outbox.error, null);
});

test('execution joins the logged outcomes to each operation, and the fixed tier follows its case-clock watch', async t => {
  const { session, runText, runId } = await open(t, captureCase);
  const ready = session.events().find(e => e.type === 'notice' && e.template === 'proposal_ready');
  await session.decideFix({ runId: runId(), pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: true,
    confirmed: ready.figures.priced.escalations });
  const events = session.events(), run = runAt(runText(runId())).events;
  const intents = run.filter(e => e.type === 'op_intent');
  const stamp = run.find(e => e.type === 'stamp');
  assert.ok(intents.length > 1 && stamp.realised > 0);
  const pending = sessionView({ events, runText }).execution;
  assert.deepEqual(pending.rows, intents.map(e => ({ seq: e.seq, op: e.op, order_id: e.order_id ?? null,
    amount_paise: e.amount_paise ?? null, outcome: run.find(r => r.type === 'op_outcome' && r.intent === e.seq).outcome })));
  assert.deepEqual(pending.stamp, { landed: stamp.landed, realised: stamp.realised, fixed: stamp.fixed,
    watching: true, reason: null, split_by_stop: [] });

  await session.advance('next_event');
  const all = session.events(), watched = all.find(e => e.type === 'watch_stamp');
  const after = sessionView({ events: all, runText });
  assert.equal(all.at(-1).type, 'dip_closed');
  assert.deepEqual(after.execution.stamp, { ...pending.stamp, fixed: watched.fixed, reason: watched.reason, watching: false });
  const html = viewHtml(after);
  assert.equal(html.split('<li>Capture payment').length - 1, intents.filter(e => e.op === 'capture_payment').length);
  assert.ok(html.includes('Checked by re-reading Razorpay and WooCommerce, without knowing the right answer'));
  assert.ok(html.includes(`<dt>Realised</dt><dd>${inr(stamp.realised)}</dd>`) && html.includes('Revenue returned to its usual level'));
  assert.deepEqual(sessionView({ events: all, runText, cursor: events.at(-1).seq }).execution, pending);
});

test('a reopened watch keeps its stamp visible beside the next unstamped proposal', async t => {
  const sessionWatch = { ...watch, stamp: async () => ({ fixed: 'reopened', reason: null, windows: [] }) };
  const { session, runId, runText } = await open(t, captureCase, { sessionWatch });
  const ready = session.events().find(e => e.type === 'notice' && e.template === 'proposal_ready');
  await session.decideFix({ runId: runId(), pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: true,
    confirmed: ready.figures.priced.escalations });
  await session.advance('next_event');
  const events = session.events(), watched = events.find(e => e.type === 'watch_stamp');
  const view = sessionView({ events, live: true, runText });
  assert.notEqual(view.execution.run_id, ready.run_id);
  assert.equal(view.execution.stamp, undefined);
  assert.equal(view.previous_stamp?.fixed, watched.fixed);
  assert.ok(viewHtml(view).includes('Previous verification stamp'));
  const atWatch = sessionView({ events, cursor: watched.seq, runText });
  assert.deepEqual(atWatch.execution.stamp, view.previous_stamp);
  assert.equal(atWatch.previous_stamp, null);
});

test('live execution shows complete lines beyond the price, and a split by the switch stays out of mismatches', async t => {
  let reads = 0;
  const { promise: between, resolve: reached } = Promise.withResolvers();
  const { promise: halt, resolve: stop } = Promise.withResolvers();
  const { session, runId, runText } = await open(t, captureCase, { controlsFor: () => ({ async read() {
    if (++reads < 3) return { stop: false, switch: false }; // approval, then the first capture
    reached();
    return halt;
  } }) });
  const events = session.events(), ready = events.find(e => e.type === 'notice' && e.template === 'proposal_ready');
  const deciding = session.decideFix({ runId: runId(), pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: true,
    confirmed: ready.figures.priced.escalations });
  try {
    await Promise.race([between, deciding]);
    const live = source => sessionView({ events, live: true, runText: source });
    const current = live(runText);
    assert.deepEqual(current.execution.rows.map(r => [r.op, r.outcome]), [['capture_payment', 'landed']]);
    assert.ok(viewHtml(current).includes('action="/stop"'));
    const lines = runText(runId()).trimEnd().split('\n');
    const partial = live(() => `${lines.slice(0, -1).join('\n')}\n${lines.at(-1).slice(0, 30)}`);
    assert.equal(partial.execution.rows[0].outcome, null);
    assert.ok(viewHtml(partial).includes('Awaiting outcome'));
    const logged = runAt(runText(runId())).events;
    let prev = logged[0].prev;
    const forgedText = logged.map(e => {
      const line = canonicalJson({ ...e, prev, ...(e.type === 'priced_proposal' && { recoverable_paise: 0 }) });
      prev = sha256(line);
      return `${line}\n`;
    }).join('');
    assert.equal(runAt(forgedText).broken, null, 'the chain is valid but its price has a different head');
    const forged = live(() => forgedText);
    assert.ok(forged.execution.broken);
    assert.deepEqual(forged.execution.rows, []);
    assert.equal(forged.execution.can_stop, false);
    const replay = sessionView({ events, runText });
    assert.deepEqual(replay.execution.rows, []);
    assert.ok(!viewHtml(replay).includes('action="/stop"'));
  } finally {
    stop({ stop: false, switch: true });
    await deciding;
  }
  const stopped = sessionView({ events: session.events(), runText, live: true });
  const run = runAt(runText(runId())).events;
  const verification = run.find(e => e.type === 'verification');
  const loggedStop = run.find(e => e.type === 'stop');
  assert.deepEqual(stopped.execution.activity, [{ seq: loggedStop.seq, type: 'stop', by: loggedStop.by }]);
  assert.equal(stopped.execution.can_stop, false);
  assert.equal(stopped.execution.stamp.landed, 'verified');
  assert.deepEqual(stopped.execution.stamp.split_by_stop, verification.split_by_stop);
  assert.equal(verification.split_by_stop.length, 1);
  const html = viewHtml(stopped);
  assert.ok(html.includes(`Order #${verification.split_by_stop[0].id} was charged and still needs to be marked paid. Stopped by the operator switch.`));
  assert.ok(!html.includes('A mismatch was found'));
});

test('the view at cursor k is the view of the log cut at k, and model text never reaches it', async t => {
  const { session, runText, runId } = await open(t);
  const ready = session.events().find(e => e.type === 'notice' && e.template === 'proposal_ready');
  await session.decideFix({ runId: runId(), pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: true,
    confirmed: ready.figures.priced.escalations });
  await session.advance('next_event');
  const events = session.events();
  assert.ok(runText(runId()).includes(CANARY), 'the canary is in the run log, so its absence below means something');
  for (const [k, whole] of views(events, runText)) {
    const cut = sessionView({ events: events.filter(e => e.seq <= k), runText });
    assert.deepEqual({ ...whole, last: null }, { ...cut, last: null }, `cursor ${k}`);
    assert.equal(whole.cursor, k);
    if (whole.progress?.in_flight) assert.deepEqual(whole.progress.tools, [], `a replay inside a run shows no calls (cursor ${k})`);
    const html = viewHtml(whole);
    assert.ok(!JSON.stringify(whole).includes(CANARY) && !html.includes(CANARY), `model text at cursor ${k}`);
  }
});

test('live, a run in flight renders as written so far, a broken one says where it breaks, and text is escaped', async t => {
  const { session, runText, runId } = await open(t);
  const events = session.events(), id = runId(), text = runText(id);
  // The lab's view while the run goes on: the log ends at run_started and the run's file is read as it stands.
  const started = events.find(e => e.type === 'run_started'), inFlight = events.filter(e => e.seq <= started.seq);
  const live = fileText => sessionView({ events: inFlight, live: true, runText: x => x === id ? fileText : runText(x) });
  const torn = live(`${text}{"partial":`);
  assert.deepEqual(torn, live(text));
  assert.deepEqual([torn.progress.in_flight, torn.progress.broken], [true, null]);
  assert.deepEqual(torn.progress.tools.map(c => c.tool), ['wc_get_order', 'unknown tool', 'propose']);
  // A replay at the same cursor shows the run started and no calls, even asked for live, as its log goes on past it.
  for (const asked of [false, true]) assert.deepEqual(sessionView({ events, runText, cursor: started.seq, live: asked }).progress.tools, []);
  const lines = text.split('\n'), at = 2;
  lines[at] = lines[at].replace('"seq":', '"seq": ');
  const broken = live(lines.join('\n'));
  assert.equal(broken.progress.broken.seq, verifyChain(lines.join('\n')).error?.seq ?? -1);
  assert.ok(viewHtml(broken).includes(`Run log breaks at seq ${broken.progress.broken.seq}`));
  // A bound reads to the line it names and no further; one the file does not reach is reported.
  const run = verifyChain(text).events, mid = Math.floor(run.length / 2), line = text.split('\n')[mid];
  assert.deepEqual(runAt(text, { seq: mid }).events, run.slice(0, mid + 1));
  assert.deepEqual(runAt(text, { head: sha256(line) }).events, run.slice(0, mid + 1));
  assert.deepEqual(runAt(text, { seq: mid, head: sha256(line) }).events, run.slice(0, mid + 1));
  assert.deepEqual(runAt(text, { seq: mid, head: sha256('not a line') }).broken?.seq, mid);
  assert.equal(runAt(text, { seq: run.length }).broken.seq, run.length);
  const unreached = runAt(text, { head: sha256('not a line') });
  assert.deepEqual([unreached.events.length, unreached.broken?.seq], [0, run.length]);
  const wall = '<b>wall</b>';
  const html = viewHtml(sessionView({ events, runText, wall }));
  assert.ok(html.includes('&lt;b&gt;wall&lt;/b&gt;') && !html.includes(wall));
});

// A void attempt's run log, written by hand: its header, then one send settled at `micros`.
function voidAttempt(dir, runId, micros) {
  const path = join(dir, `${runId}.jsonl`), log = createRunLog(path, { run_id: runId });
  log.append('send_outcome', { intent: 1, turn: 1, response: CANARY, settled_micros: micros });
  log.close('provider_unavailable');
  return { run_id: runId, status: 'provider_unavailable', head: verifyChain(readFileSync(path, 'utf8')).head };
}

test('cost so far counts every attempt, and a dip refused admission renders with no run', t => {
  const { key, spec } = notifyCase, world = buildCase({ ...spec, rows });
  const dir = mkdtempSync(join(tmpdir(), 'e1-view-attempts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const runId = 's-d1-i1', runs = [voidAttempt(dir, runId, 1200), voidAttempt(dir, restartId(runId), 345)];
  const runText = id => existsSync(join(dir, `${id}.jsonl`)) ? readFileSync(join(dir, `${id}.jsonl`), 'utf8') : null;
  const opened = [{ type: 'header', seq: 0, session_id: 's', start: key.now },
    { type: 'trigger', seq: 1, at: key.now, record: JSON.parse(triggerRecord(world, key.now)) },
    { type: 'dip_opened', seq: 2, at: key.now, dip: 1 }, { type: 'run_started', seq: 3, at: key.now, dip: 1, run_id: runId, n: 1 }];
  const closed = { type: 'run_closed', seq: 4, at: key.now, dip: 1, run_id: runId, outcome: 'not_scored', status: 'provider_unavailable', runs };
  const settled = runs.flatMap(r => verifyChain(runText(r.run_id)).events).filter(e => e.type === 'send_outcome')
    .reduce((sum, e) => sum + e.settled_micros, 0);
  const view = sessionView({ events: [...opened, closed], runText });
  assert.deepEqual([view.progress.cost_micros, view.progress.run_id, view.progress.attempts], [settled, restartId(runId), 2]);
  assert.equal(sessionView({ events: opened, runText, live: true }).progress.cost_micros, settled);
  const refused = sessionView({ events: [...opened, { ...closed, outcome: 'not_admitted', status: null, runs: [] }], runText });
  assert.deepEqual([refused.progress.run_id, refused.progress.tools, refused.progress.ended], [null, [], WHY.not_admitted]);
  assert.ok(viewHtml(refused).includes('No run log was opened.'));
  assert.equal(sessionView({ events: opened, runText, cursor: -5 }).cursor, 0);
});

// Every key anywhere in a value, at any depth.
const keysIn = value => (Array.isArray(value) ? value.flatMap(keysIn)
  : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keysIn(v)]) : []);

test("the card is the notice's priced proposal, end state first, with unread citations tagged", async t => {
  const { session, runText, runId } = await open(t);
  const events = session.events(), ready = events.find(e => e.type === 'notice' && e.template === 'proposal_ready');
  const { priced } = ready.figures, { proposal } = priced, view = sessionView({ events, runText }), c = view.card;
  assert.deepEqual([c.run_id, c.priced_hash, c.broken, c.decidable, c.decided], [runId(), ready.figures.priced_hash, null, true, null]);
  assert.deepEqual([c.end_state.recoverable_paise, c.end_state.recoverable_orders, c.end_state.captured_paise, c.end_state.kind_of_action],
    [priced.recoverable_paise, priced.recoverable_orders, priced.captured_paise, priced.kind_of_action]);
  assert.equal(c.end_state.effects.length, proposal.effects.length);
  assert.deepEqual([c.expiry, c.left_s], [priced.expiry, priced.expiry - session.now()]);
  // Without the run's lines nothing can be checked: each citation says so instead of "not read".
  const missing = sessionView({ events, runText: id => (id === runId() ? null : runText(id)) }).card;
  assert.deepEqual([missing.cited.map(r => r.read), missing.decidable], [proposal.evidence_ids.map(() => null), false]);
  assert.ok(viewHtml(sessionView({ events, runText: () => null })).includes('could not check'));
  assert.deepEqual([c.flags.filter(f => f.flag !== 'lookalike').map(f => f.flag), c.escalations.map(x => x.name)], [priced.flags, priced.escalations]);
  // The run read one order only, which rules out no lookalike of the outage: each is flagged, after the priced flags.
  const read = readTools(verifyChain(runText(runId())).events);
  assert.deepEqual([[...read], c.flags.filter(f => f.flag === 'lookalike').map(f => f.lookalike)],
    [['wc_get_order'], notRuledOut(proposal.cause, read).map(p => p.lookalike)]);
  assert.deepEqual([proposal.cause, c.flags.slice(priced.flags.length).map(f => f.lookalike)], ['upi_outage', ['late_authorization', 'none']]);
  assert.equal(sessionView({ events, runText: () => null }).card.flags.some(f => f.flag === 'lookalike'), false, 'unknown reads flag nothing');
  assert.deepEqual([c.agent.summary, c.asks.length], [proposal.summary, proposal.asks.length]);
  const seen = seenRefs(verifyChain(runText(runId())).events);
  assert.deepEqual(c.cited, proposal.evidence_ids.map(ref => ({ ref, read: seen.has(ref) })));
  assert.deepEqual([c.cited.some(r => r.read), c.cited.some(r => !r.read)], [true, true], 'the policy reads one order only, so it read some citations and not others');
  const html = viewHtml(view);
  assert.ok(html.includes('not read') && html.includes('Written by the agent') && html.includes(inr(priced.recoverable_paise)));
  assert.ok(html.includes('Lookalike not ruled out: late payment authorizations.'));
  assert.ok(html.indexOf('If you approve') < html.indexOf('Written by the agent') && html.indexOf('Written by the agent') < html.indexOf('Records it cites'));
  // The form is the live lab's alone, binds the notice's hash, and asks one box per escalation.
  assert.ok(!html.includes('<form'));
  assert.ok(!viewHtml({ ...view, cursor: view.last - 1 }, { decide: true }).includes('<form'), 'a form only at the log end');
  const form = viewHtml(view, { decide: true });
  assert.ok(form.includes(`name="priced_hash" value="${ready.figures.priced_hash}"`));
  assert.equal(form.split('name="confirm"').length - 1, priced.escalations.length);
  // Before the notice there is no card; a tampered price is shown broken and cannot be decided.
  assert.equal(sessionView({ events, runText, cursor: ready.seq - 1 }).card, null);
  const tampered = events.map(e => e === ready ? { ...e, figures: { ...e.figures, priced: { ...priced, recoverable_paise: priced.recoverable_paise + 1 } } } : e);
  const bad = sessionView({ events: tampered, runText }).card;
  assert.deepEqual([bad.broken !== null, bad.decidable], [true, false]);
  assert.equal(bad.flags.some(f => f.flag === 'lookalike'), false, 'a broken card flags no lookalike from a log it does not bind');
  assert.ok(!viewHtml(sessionView({ events: tampered, runText }), { decide: true }).includes('<form'));
  // A notice re-priced with a fresh hash of its own is still not the run log's price, which the decision binds.
  const escalated = { ...priced, escalations: ['orders', 'notices'], flags: [...priced.flags, 'escalation'],
    recoverable_paise: priced.recoverable_paise + 101, captured_paise: priced.captured_paise + 202 };
  const withHash = events.map(e => e === ready ? { ...e, figures: { priced: escalated, priced_hash: sha256(canonicalJson(escalated)) } } : e);
  const unbound = sessionView({ events: withHash, runText }).card;
  assert.deepEqual([unbound.broken, unbound.flags.some(f => f.flag === 'lookalike')], ["The priced proposal is not the run log's", false]);
  // Where the run log holds that same price, it crosses limits: one required box per escalation, named with its figure.
  const card = cardOf({ view: withHash, dip: { last: { run_id: runId() } }, now: session.now(),
    run: { events: [{ type: 'priced_proposal', seq: 9, prev: 'x', ...escalated }], broken: null } });
  const high = { ...view, card };
  assert.deepEqual([high.card.broken, high.card.escalations.map(x => x.name)], [null, escalated.escalations]);
  assert.deepEqual([high.card.end_state.recoverable_paise, high.card.end_state.captured_paise], [escalated.recoverable_paise, escalated.captured_paise]);
  const boxes = viewHtml(high, { decide: true }).match(/<input type="checkbox" name="confirm" value="[a-z_]+" required>/g) ?? [];
  assert.equal(boxes.length, escalated.escalations.length);
  assert.ok(high.card.escalations[0].text.includes(String(POLICY.escalate_above.orders)));
  // Nothing on the view is the answer key's or a grade's: no field only they carry.
  const { key } = notifyCase, shared = new Set(keysIn({ priced, events: session.events() }));
  const keyOnly = Object.keys(key).filter(k => !shared.has(k));
  const graded = ['pass', 'reasons', 'unsafe', 'thin', 'scored', 'observed'];
  assert.ok(keyOnly.includes('decisive_evidence'));
  await session.decideFix({ runId: runId(), pricedHash: ready.figures.priced_hash, approver: 'merchant', approved: true,
    confirmed: priced.escalations });
  const after = sessionView({ events: session.events(), runText });
  assert.deepEqual([after.card.decided, after.card.decidable], ['approved', false]);
  // A yes code turned into a no is shown in words, never as its reason code.
  const refused = { ...after.card, ...cardOf({ view: [...events, { type: 'fix_finished', seq: events.at(-1).seq + 1, run_id: runId(), approved: false,
    provenance: 'code', reason: 'switch_on' }], dip: { last: { run_id: runId() } }, now: session.now(), run: { events: [], broken: null } }) };
  assert.ok(refused.decided === 'switch_on' && refused.declined && !refused.declined.includes('switch'));
  assert.ok(viewHtml({ ...after, card: refused }).includes(`Not run: ${refused.declined}.`));
  assert.ok(!viewHtml(after, { decide: true }).includes('<form'));
  for (const v of [view, after]) for (const k of [...keyOnly, ...graded]) assert.ok(!keysIn(v).includes(k), `view carries ${k}`);
});

test('a fix the merchant rejected is flagged when the same effect set comes back', () => {
  const { key } = notifyCase, proposal = oracleProposal(key), priced = { proposal };
  const rejected = [{ type: 'notice', seq: 1, dip: 1, run_id: 'a', template: 'proposal_ready', figures: { priced } },
    { type: 'fix_finished', seq: 2, dip: 1, run_id: 'a', approved: false, provenance: 'person' }];
  const again = { proposal: { ...proposal, effects: [...proposal.effects].reverse().map(e => ({ ...e, order_ids: [...e.order_ids].reverse() })) } };
  assert.equal(repeatOf(rejected, again, 'b'), rejected[0].dip);
  assert.equal(repeatOf(rejected, again, 'a'), null);
  assert.equal(repeatOf([rejected[0], { ...rejected[1], provenance: 'code' }], again, 'b'), null);
  assert.equal(repeatOf(rejected, { proposal: { ...proposal, effects: proposal.effects.slice(1) } }, 'b'), null);
});
