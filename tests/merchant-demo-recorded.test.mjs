// Ticket 10: the recorded incident on the screens, checked against the masked log of the run that was chosen, and worked
// out again in full where the original log is kept.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { leaks } from '../e1/export.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { demoHtml } from '../merchant-demo/page.mjs';
import { runBranch } from '../merchant-demo/branches.mjs';
import { demoStore } from '../merchant-demo/recording.mjs';
import { LOG, RECORDED, STEPS, recordedText, returned, unsupported } from '../scripts/merchant-demo-recorded.mjs';

const committed = readFileSync(RECORDED, 'utf8').replace(/\r\n/g, '\n');
const read = (edit = () => {}) => { const raw = JSON.parse(committed); edit(raw); return readIncident(raw); };
const calls = returned();
const ORIGINAL = 'outputs/merchant-demo/merchant-demo-1/merchant-demo-1-r1-84af391be34a.jsonl';
const claim = (raw, id) => raw.evidence.claims.find(c => c.id === id);

test('the committed alert, proposal and words are what the masked log and the store make, and so is what follows each decision', async () => assert.equal(await recordedText(), committed));

test('the original log makes the committed incident, evidence included', { skip: !existsSync(ORIGINAL) && 'the original log is private' }, async () => assert.equal(await recordedText(ORIGINAL), committed));

test('every figure and record in the evidence is in the log', () => {
  const odd = edit => { const { evidence } = JSON.parse(committed); edit(evidence); return unsupported(evidence); };
  const fields = (e, id) => e.records.find(r => r.id === id).observations[0].fields;
  assert.deepEqual(odd(() => {}), []);
  assert.deepEqual(odd(e => { e.claims.find(c => c.id === 'c7').working.totals = ['₹3,60,078.73']; }), ['c7']);
  assert.deepEqual(odd(e => { e.claims.find(c => c.id === 'c5').working.periods[0].from = '2026-11-17 16:00:00'; }), ['c5']);
  assert.deepEqual(odd(e => { fields(e, 'order:10836').status = 'processing'; }), ['order:10836']);
  assert.deepEqual(odd(e => { fields(e, 'ga4:2026-11-18').sessions = 1812; }), ['ga4:2026-11-18']);
  assert.deepEqual(odd(e => { e.records.find(r => r.kind === 'webhook').id = 'evt_other'; }), ['evt_other']);
});

test('the committed log is whole, masked, and names the log that was recorded', () => {
  const text = readFileSync(LOG, 'utf8'), { ok, events: [header] } = verifyChain(text);
  assert.ok(ok);
  assert.equal(header.masked.original_sha256, read().source.investigation.log_sha256);
  for (const each of [text, committed]) assert.deepEqual(leaks(each), []);
});

test('it reads as recorded, with the report as the proof of payment and the connection left unrepaired', () => {
  const { gap, proposal, findings, disclosure } = read();
  assert.deepEqual(gap, { explained_paise: 2724747, untimed_paise: 0, unexplained_paise: 8799381 });
  assert.deepEqual([proposal.actions, proposal.matched_by, proposal.leaves_connection], [['mark_orders_paid'], 'report', true]);
  assert.deepEqual(findings.map(f => f.standing), ['confirmed', 'confirmed', 'confirmed', 'likely', 'unknown', 'unknown']);
  assert.match(disclosure.investigation, /DeepSeek-V4\.1-Flash.*recorded 2026-12-25\. The short captions are ours/);
  assert.match(disclosure.consequences, /prepared in a simulator/);
  const html = demoHtml(read());
  for (const text of ['did not open the payment records themselves', 'does not repair the connection', 'Mark 7 orders as paid']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Not available yet|turn(ed)? back on|merchant-demo-1/);
});

const { events } = verifyChain(readFileSync(LOG, 'utf8')), logged = type => events.filter(e => e.type === type);
const branch = (over = {}) => runBranch({ store: demoStore(), proposal: logged('proposal')[0].arguments, approved: true, follows: 'a'.repeat(64),
  starts_at: logged('decision')[0].approval.world_state_hash, ...over });

test('approving marks the seven paid and repairs nothing, and gives the revenue the recorded run itself went on to see', () => {
  const { approve } = read().branches;
  assert.deepEqual([approve.changed, approve.connection_repaired, approve.revenue.fixed], ['all', false, 'resolved']);
  assert.deepEqual(approve.windows.map(w => [w.from, w.revenue_paise, w.weeks]), logged('watch_window').map(w => [w.from, w.revenue_paise, w.weeks]));
});

test('while the connection stays broken more orders get stuck, and repairing it as well stops that', async () => {
  // Counted apart from this code on 2026-12-26: 66 pending orders with a captured payment after the 48 hours, seven of them the proposed ones.
  assert.deepEqual(read().branches.approve.newly_stuck, { orders: 59, paise: 64627687 });
  const { effects, ...rest } = logged('proposal')[0].arguments;
  const both = await branch({ proposal: { ...rest, effects: [...effects, { type: 'enable_webhook', order_ids: [] }] } });
  assert.deepEqual([both.applied.length, both.connection_repaired, both.newly_stuck], [7, true, { orders: 0, paise: 0 }]);
  // The money is the same either way: what is not stuck is counted as revenue.
  const earned = ({ windows }) => windows.reduce((sum, w) => sum + w.revenue_paise, 0);
  assert.equal(earned(both), earned(read().branches.approve) + 64627687);
});

test('rejecting changes nothing in the store, and the money stays unrecovered', async () => {
  const { reject } = read().branches;
  assert.deepEqual([reject.changed, reject.recovered_paise, reject.connection_repaired], ['none', 0, false]);
  // The run itself refuses a rejection after which the store's own hash is different.
  assert.deepEqual(await branch({ approved: false }), { follows: 'a'.repeat(64), applied: [], connection_repaired: false, newly_stuck: null, windows: [] });
});

test('a decision is not carried out on a store other than the one the recording’s decision saw', () => assert.rejects(branch({ starts_at: 'b'.repeat(64) }), /not the one the recording’s decision saw/));

test('every step stands for calls that ran, in the order of their main calls', () => {
  const first = STEPS.map(({ tools }) => tools.map(tool => calls.find(c => c.tool === tool)?.seq));
  assert.ok(first.flat().every(Number.isInteger));
  assert.deepEqual(first.map(([seq]) => seq), first.map(([seq]) => seq).sort((a, b) => a - b));
  for (const { id, tools, claims } of STEPS) for (const { report } of claims.map(c => claim(read(), c))) assert.ok(!report || tools.includes(report), `${id}: ${report}`);
});

test('in the log, the report has no pending order but the seven proposed', () => {
  const rows = calls.find(c => c.tool === 'compare_records').result.rows.filter(r => r.woocommerce_status === 'pending');
  assert.deepEqual(rows.map(r => [r.razorpay_status, r.window]), [['captured', { count: 7, inr: 27247.47 }]]);
  // Razorpay's own amounts agree in total: what it captured, less what the store counts as paid, is what the seven are worth.
  const paise = id => Math.round(Number(claim(read(), id).working.totals[0].replace(/[₹,]/g, '')) * 100);
  assert.equal(paise('c7') - paise('c1'), read().proposal.recoverable_paise);
});

test('the report is proof only when it matches the proposed orders exactly', () => {
  const order = raw => raw.evidence.records.find(r => r.id === 'order:10836'), refused = edit => assert.throws(() => read(edit), /order 10836 has no captured payment/);
  refused(raw => { claim(raw, 'c4').working.totals = ['8']; });
  refused(raw => { claim(raw, 'c3').working.totals = ['₹27,247.48']; });
  refused(raw => { claim(raw, 'c4').label = 'unchecked'; });
  refused(raw => { claim(raw, 'c4').working.filters.pop(); });
  refused(raw => { claim(raw, 'c4').working.periods[0].from = '2026-11-16 15:00:00'; });
  refused(raw => { claim(raw, 'c4').working.as_of = '2026-11-18 16:00:00'; });
  refused(raw => { raw.proposal.orders.pop(); });
  refused(raw => { order(raw).observations.at(-1).fields.created_at = '2026-11-17 14:59:59'; });
  refused(raw => { order(raw).observations.at(-1).at = '2026-11-18 14:00:00'; });
  // What the investigation saw of the payments wins over the report: one that failed, one opened of seven, or none found.
  const payment = status => raw => {
    order(raw).related.push({ id: 'pay_Example0000001', uncertain: false });
    raw.evidence.records.push({ id: 'pay_Example0000001', kind: 'payment', related: [], observations: [{ at: '2026-11-18 15:00:00', fields: { status, captured: status === 'captured', amount_paise: 307311, refunded_paise: 0 } }] });
  };
  refused(payment('failed'));
  assert.throws(() => read(payment('captured')), /order 10839 has no captured payment/);
  refused(raw => { raw.evidence.citations.push({ ref: 'order_Example0000001', side_finding: null, state: 'no_payments', records: [], named_by: [] }); });
});
