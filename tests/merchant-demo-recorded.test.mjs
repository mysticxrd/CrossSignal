// Tickets 10 and 13: the recorded incidents on the screens, checked against the masked logs of the runs that were chosen,
// and worked out again in full where the original logs are kept.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openCaseClock } from '../e1/clock.mjs';
import { leaks } from '../e1/export.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { snapshotWorld } from '../e1/verifier.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { dashboardHtml } from '../merchant-demo/dashboard.mjs';
import { runBranch } from '../merchant-demo/branches.mjs';
import { demoStore } from '../merchant-demo/recording.mjs';
import { INCIDENTS, recordedText, returned, unsupported } from '../scripts/merchant-demo-recorded.mjs';

const { log: LOG } = INCIDENTS.first, textOf = ({ file }) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const committed = textOf(INCIDENTS.first), next = textOf(INCIDENTS.second);
const read = (edit = () => {}) => { const raw = JSON.parse(committed); edit(raw); return readIncident(raw); };
const calls = returned(LOG), nextCalls = returned(INCIDENTS.second.log);
const ORIGINALS = { first: 'outputs/merchant-demo/merchant-demo-1/merchant-demo-1-r1-84af391be34a.jsonl', second: 'outputs/merchant-demo/merchant-demo-2/merchant-demo-2-r3-a9fe2947dccb.jsonl' };
const claim = (raw, id) => raw.evidence.claims.find(c => c.id === id);

for (const [name, incident] of Object.entries(INCIDENTS)) {
  test(`${name}: the committed alert, proposal and words are what the masked log and the store make, and so is what follows each decision`, async () => assert.equal(await recordedText(incident), textOf(incident)));

  test(`${name}: the original log makes the committed incident, evidence included`, { skip: !existsSync(ORIGINALS[name]) && 'the original log is private' }, async () => assert.equal(await recordedText(incident, ORIGINALS[name]), textOf(incident)));

  test(`${name}: the committed log is whole, masked, and names the log that was recorded`, () => {
    const text = readFileSync(incident.log, 'utf8'), { ok, events: [header] } = verifyChain(text);
    assert.ok(ok);
    assert.equal(header.masked.original_sha256, readIncident(JSON.parse(textOf(incident))).source.investigation.log_sha256);
    for (const each of [text, textOf(incident)]) assert.deepEqual(leaks(each), []);
  });

  test(`${name}: every step stands for calls that ran, in the order of their main calls`, () => {
    const ran = returned(incident.log), first = incident.steps.map(({ tools }) => tools.map(tool => ran.find(c => c.tool === tool)?.seq));
    assert.ok(first.flat().every(Number.isInteger));
    assert.deepEqual(first.map(([seq]) => seq), first.map(([seq]) => seq).sort((a, b) => a - b));
    const raw = JSON.parse(textOf(incident));
    for (const { id, tools, claims } of incident.steps) for (const { report } of claims.map(c => claim(raw, c))) assert.ok(!report || tools.includes(report), `${id}: ${report}`);
  });
}

test('every figure and record in the evidence is in the log', () => {
  const odd = edit => { const { evidence } = JSON.parse(committed); edit(evidence); return unsupported(evidence, calls); };
  const fields = (e, id) => e.records.find(r => r.id === id).observations[0].fields;
  assert.deepEqual(odd(() => {}), []);
  assert.deepEqual(odd(e => { e.claims.find(c => c.id === 'c7').working.totals = ['₹3,60,078.73']; }), ['c7']);
  assert.deepEqual(odd(e => { e.claims.find(c => c.id === 'c5').working.periods[0].from = '2026-11-17 16:00:00'; }), ['c5']);
  assert.deepEqual(odd(e => { fields(e, 'order:10836').status = 'processing'; }), ['order:10836']);
  assert.deepEqual(odd(e => { fields(e, 'ga4:2026-11-18').sessions = 1812; }), ['ga4:2026-11-18']);
  assert.deepEqual(odd(e => { e.records.find(r => r.kind === 'webhook').id = 'evt_other'; }), ['evt_other']);
});

test('it reads as recorded, with the report as the proof of payment and the connection left unrepaired', () => {
  const { gap, proposal, findings, disclosure } = read();
  assert.deepEqual(gap, { explained_paise: 2724747, untimed_paise: 0, unexplained_paise: 8799381 });
  assert.deepEqual([proposal.actions, proposal.matched_by, proposal.leaves_connection], [['mark_orders_paid'], 'report', true]);
  assert.deepEqual(findings.map(f => f.standing), ['confirmed', 'confirmed', 'confirmed', 'likely', 'unknown', 'unknown']);
  assert.match(disclosure.investigation, /DeepSeek-V4\.1-Flash.*recorded 2026-12-25\.$/);
  assert.match(disclosure.consequences, /prepared in a simulator/);
  const html = dashboardHtml([read(), readIncident(JSON.parse(next))]);
  for (const text of ['The payment records were not opened.', 'The connection to Razorpay is not repaired.', 'Mark 7 orders as paid?']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /turn(ed)? back on|merchant-demo-1/);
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
  const { list, ...stuck } = read().branches.approve.newly_stuck;
  assert.deepEqual([stuck, list.length], [{ orders: 59, paise: 64627687 }, 59]);
  const { effects, ...rest } = logged('proposal')[0].arguments;
  const both = await branch({ proposal: { ...rest, effects: [...effects, { type: 'enable_webhook', order_ids: [] }] } });
  assert.deepEqual([both.applied.length, both.connection_repaired, both.newly_stuck], [7, true, []]);
  // The money is the same either way: what is not stuck is counted as revenue.
  const earned = ({ windows }) => windows.reduce((sum, w) => sum + w.revenue_paise, 0);
  assert.equal(earned(both), earned(read().branches.approve) + 64627687);
});

// What each day and order of a history says, as [revenue, a week earlier, paid orders, a week earlier, past the alert line].
const historyIn = text => readIncident(JSON.parse(text)).history;
test('the week before each alert is the store\'s own, and ends at the alert', () => {
  // Counted apart from this code on 2026-12-31, from the store's orders and when each was paid.
  const DAYS = { first: [[26585188, 19299554, 51, 29, false], [43959071, 16117767, 71, 29, false], [38382118, 30100645, 57, 43, false], [13550212, 21332128, 24, 24, true],
    [29859643, 30854065, 44, 37, false], [48608465, 26922981, 85, 50, false], [33283125, 44807253, 58, 73, true]],
  second: [29471200, 51312800, 20574400, 13666400, 43788800, 54797600, 25880473] };
  const { days } = historyIn(committed), after = historyIn(next).days;
  assert.deepEqual(days.map(d => [d.revenue_paise, d.week_before.revenue_paise, d.paid_orders, d.week_before.paid_orders, d.crossed]), DAYS.first);
  assert.deepEqual([after.map(d => d.revenue_paise), after.map(d => d.crossed)], [DAYS.second, [false, false, false, true, false, false, true]]);
  assert.equal(days.at(-1).below_pct, read().alert.gap_pct);
  assert.equal(days[5].below_pct, -80.55);
});

test('an order that was unpaid at the alert can be stuck after it', () => {
  const late = raw => newlyStuck(raw, raw.history.orders.find(o => o.status === 'failed'));
  const { newly_stuck, days } = read(late).branches.approve;
  assert.deepEqual([newly_stuck.orders, days.map(day => day.stuck.orders)], [60, [33, 27]]);
});

test('the two days after the alert carry on from it: the week before is the history\'s, and every new stuck order is in the day it was placed', () => {
  const { alert, history, branches: { approve, reject } } = read(), { monitor } = readIncident(JSON.parse(next)).branches;
  assert.deepEqual([approve.days[0].from, approve.days[1].from], [alert.now, approve.days[0].to]);
  assert.deepEqual(approve.days.map(d => d.week_before.revenue_paise), history.days.slice(0, 2).map(d => d.revenue_paise));
  // Counted apart from this code on 2026-12-31. The first store's second day is 23.51% down, so the alert's rule does not hold for it.
  assert.deepEqual(approve.days.map(d => [d.revenue_paise, d.below_pct, d.crossed, d.stuck.orders, d.stuck.paise]), [[22344716, 15.95, false, 32, 34195650], [33625704, 23.51, false, 27, 30432037]]);
  assert.deepEqual(monitor.days.map(d => [d.revenue_paise, d.below_pct, d.crossed, d.stuck.orders]), [[30204687, -2.49, false, 0], [45717485, 10.9, false, 0]]);
  assert.equal(approve.days[0].stuck.paise + approve.days[1].stuck.paise, approve.newly_stuck.paise);
  assert.equal(reject.days, null);
  // A follow-up that starts later cannot carry on from the alert, so there are no days to draw.
  const later = read(raw => { for (const w of raw.branches.approve.windows) { w.from += 3600; w.to += 3600; for (const week of w.weeks) week.from += 3600; } });
  assert.equal(later.branches.approve.days, null);
});

// The dashboard lists an unpaid order 48 hours later too, so nothing may have changed for one the follow-up does not name.
test('an order that was unpaid at the alert is still unpaid 48 hours later, and each order has its group at each moment', async () => {
  for (const [name, raw] of [['first', committed], ['second', next]]) {
    const { alert, orders } = readIncident(JSON.parse(raw)), store = demoStore(INCIDENTS[name].store), dir = mkdtempSync(join(tmpdir(), 'merchant-demo-'));
    const sim = openSimulator({ world: store.world, clock: openCaseClock({ world: store.world, now: alert.now + 2 * 86400 }).now, journal: join(dir, 'later.sim.jsonl'), rebuild: store.rebuild });
    try {
      const { orders: after, links, payments } = await snapshotWorld(sim.backend), paid = new Set(Object.values(payments).filter(p => p.status === 'captured').map(p => p.order_id));
      const unpaid = orders.filter(o => o.groups.later === 'unpaid');
      assert.ok(unpaid.length);
      for (const { id } of unpaid) assert.ok(after[id].status === 'failed' && !paid.has(links[id]), `${name}: order ${id}`);
    } finally { sim.close(); rmSync(dir, { recursive: true, force: true }); }
  }
  // One that customers paid for after the alert moves to the stuck ones, and is still one row.
  const { orders } = read(raw => newlyStuck(raw, raw.history.orders.find(o => o.status === 'failed'))), moved = orders.filter(o => o.groups.alert === 'unpaid' && o.groups.later === 'stuck');
  assert.deepEqual([moved.length, orders.length, new Set(orders.map(o => o.id)).size], [1, 130, 130]);
});

test('the orders of the last day are grouped by what the store and Razorpay say, and the stuck ones are those proposed', () => {
  const groups = ({ orders }) => ['counted', 'stuck', 'unpaid'].map(group => orders.filter(o => o.group === group).length);
  assert.deepEqual([groups(historyIn(committed)), groups(historyIn(next))], [[58, 7, 6], [39, 0, 2]]);
  assert.deepEqual(historyIn(committed).orders.filter(o => o.group === 'stuck').map(({ id, paise }) => ({ id, paise })), read().proposal.orders);
});

// Each breaks the recorded history in one way.
const order = (raw, id) => raw.history.orders.find(o => o.id === id), last = raw => raw.history.days.at(-1);
const newlyStuck = (raw, { id, placed_at, paise }) => raw.branches.approve.newly_stuck.unshift({ id, placed_at, paise });
for (const [name, edit, reason] of [
  ['six days', raw => { raw.history.days.shift(); }, /are not seven/],
  ['a day at other hours', raw => { raw.history.days[2].from += 3600; }, /day 3 is not the 24 hours ending 4 days before the alert/],
  ['a day with orders and no money', raw => { raw.history.days[0].revenue_paise = 0; }, /day 1 is not a number of paid orders and their worth/],
  ['a day someone marked', raw => { raw.history.days[0].crossed = true; }, /unknown field crossed/],
  ['a last day that is not the alert\'s', raw => { last(raw).revenue_paise -= 1; }, /does not end with the alert's own revenue/],
  ['another week to compare with', raw => { last(raw).week_before.revenue_paise += 1; }, /does not end with the alert's own revenue/],
  ['a paid order left out', raw => { raw.history.orders.splice(raw.history.orders.findIndex(o => o.status === 'processing'), 1); }, /do not add up to the last day/],
  ['a paid order worth something else', raw => { raw.history.orders[0].paise += 1; }, /do not add up to the last day/],
  ['an order from another day', raw => { raw.history.orders[0].placed_at -= 86400; }, /was not placed in the alert's 24 hours/],
  ['orders out of time order', raw => { raw.history.orders.reverse(); }, /is not in the order it was placed/],
  ['no history', raw => { raw.history = null; }, /history is missing/],
  ['a proposed order left out', raw => { raw.history.orders = raw.history.orders.filter(o => o.id !== 10836); }, /10836 is not the stuck order the proposal names/],
  ['a proposed order placed at another time', raw => { order(raw, 10836).placed_at += 1; }, /10836 is not the stuck order the proposal names/],
  ['a stuck order nobody proposed', raw => { raw.history.orders.find(o => o.status === 'failed').status = 'pending'; raw.history.orders.find(o => o.status === 'pending' && o.payment === 'failed').payment = 'captured'; }, /is stuck, but nobody proposed it/],
  ['an order counted at the alert and stuck after it', raw => { newlyStuck(raw, raw.history.orders[0]); }, /newly stuck, which is not what the history says/],
  ['an unpaid order that is worth more once stuck', raw => { const o = raw.history.orders.find(o => o.status === 'failed'); newlyStuck(raw, { ...o, paise: o.paise + 1 }); }, /not what the history says/],
  ['a new stuck order from the last day that the list lacks', raw => { newlyStuck(raw, { ...raw.history.orders[0], id: 9 }); }, /not what the history says/],
  ['a proposed order shown as unpaid', raw => { order(raw, 10836).payment = 'failed'; }, /10836 is not the stuck order the proposal names/],
  ['a proposed order worth something else', raw => { order(raw, 10836).paise += 1; }, /10836 is not the stuck order the proposal names/],
  ['a state no screen knows', raw => { order(raw, 10836).payment = 'refunded'; }, /10836 is pending with payment refunded, which the demo cannot show/],
  ['a follow-up that says something else of the week before', raw => { raw.branches.approve.windows[1].weeks[0].revenue_paise += 1; }, /window 2 and the history disagree about the week before/],
  ['a customer in the list', raw => { raw.history.orders[0].email = 'someone@example.com'; }, /unknown field email/],
]) test(`refused: ${name}`, () => assert.throws(() => read(edit), reason));

test('rejecting changes nothing in the store, and the money stays unrecovered', async () => {
  const { reject } = read().branches;
  assert.deepEqual([reject.changed, reject.recovered_paise, reject.connection_repaired], ['none', 0, false]);
  // The run itself refuses a rejection after which the store's own hash is different.
  assert.deepEqual(await branch({ approved: false }), { follows: 'a'.repeat(64), applied: [], connection_repaired: false, newly_stuck: null, windows: [] });
});

test('a decision is not carried out on a store other than the one the recording’s decision saw', () => assert.rejects(branch({ starts_at: 'b'.repeat(64) }), /not the one the recording’s decision saw/));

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

test('every figure and record in the second evidence is in its log', () => {
  const odd = (id, field, value) => { const { evidence } = JSON.parse(next); if (id) evidence.records.find(r => r.id === id).observations[0].fields[field] = value; return unsupported(evidence, nextCalls); };
  assert.deepEqual(odd(), []);
  for (const [id, field, value] of [['ga4:2026-11-18', 'checkouts', 93], ['ga4:2026-11-18', 'purchase_paise', 25880474], ['pay_aWu6AGWcWy0oN3', 'status', 'captured'], ['pay_1bz0VNww56Y87B', 'amount_paise', 1],
    ['deploy:1840000102', 'created_at', '2026-11-18 11:45:00'], ['issue:670', 'status', 'closed'], ['msg_6gr1SIUgolb2rU', 'created_at', '2026-11-18 16:49:43']]) assert.deepEqual(odd(id, field, value), [id], `${id} ${field}`);
});

test('the second reads as recorded, with nothing proposed, a simulated follow-up and the coupon complaints told', () => {
  const { alert, gap, proposal, findings, disclosure } = readIncident(JSON.parse(next));
  assert.deepEqual([alert.gap_pct, gap, proposal], [34.21, { explained_paise: 0, untimed_paise: 0, unexplained_paise: alert.gap_paise }, null]);
  assert.deepEqual(findings.map(f => f.standing), ['confirmed', 'confirmed', 'confirmed', 'confirmed', 'likely', 'likely', 'unknown', 'unknown']);
  assert.match(disclosure.investigation, /DeepSeek-V4\.1-Flash.*recorded 2026-12-27/);
  assert.equal(disclosure.consequences, 'What follows was prepared in a simulator');
});

test('changing nothing changes nothing in the store, and gives the revenue the recorded run itself went on to see', async () => {
  const { alert, branches: { monitor } } = readIncident(JSON.parse(next)), { events: ran } = verifyChain(readFileSync(INCIDENTS.second.log, 'utf8'));
  const { approval } = ran.find(e => e.type === 'decision'), { arguments: proposal } = ran.find(e => e.type === 'proposal');
  assert.deepEqual([monitor.changed, monitor.connection_repaired, monitor.newly_stuck, monitor.revenue.fixed], ['none', false, { orders: 0, paise: 0, list: [] }, 'resolved']);
  // The run watched from the next day, as it had asked to. Its first day is the second of these 48 hours.
  const watched = ran.find(e => e.type === 'watch_window'), [day, second] = monitor.windows;
  assert.deepEqual([day.from, second.from, second.revenue_paise, second.weeks], [alert.now, watched.from, watched.revenue_paise, watched.weeks]);
  const from = { store: demoStore(INCIDENTS.second.store), proposal, approved: true, follows: 'a'.repeat(64), starts_at: approval.world_state_hash };
  // The run itself refuses if the store's own hash is different after the 48 hours.
  const { follows, applied, connection_repaired, newly_stuck, windows } = JSON.parse(next).branches.monitor;
  assert.deepEqual({ ...await runBranch(from), follows }, { follows, applied, connection_repaired, newly_stuck, windows });
  // It belongs to its own recording and store: neither the first store nor another log will do.
  await assert.rejects(runBranch({ ...from, store: demoStore() }), /not the one the recording’s decision saw/);
  const raw = JSON.parse(next);
  raw.branches.monitor.follows = JSON.parse(committed).source.investigation.log_sha256;
  assert.throws(() => readIncident(raw), /branches\.monitor does not follow this incident's recording/);
});

// The evidence shows neither a message's words nor that a list is complete, so what our captions add is checked here.
test('the second incident’s captions say what its log says', () => {
  const [{ result: compared }, { result: stats }, { result: deploys }] = ['compare_records', 'webhook_delivery_stats', 'list_deploys'].map(tool => nextCalls.find(c => c.tool === tool));
  assert.deepEqual(compared.rows.map(r => [r.woocommerce_status, r.razorpay_status, r.window.count]), [['processing', 'captured', 39], ['failed', 'failed', 2]]);
  assert.deepEqual(stats.rows.filter(r => r.event === 'order.paid').map(r => [r.window.deliveries, r.window.delivered_first_try]), [[39, 39]]);
  assert.equal(deploys.map(d => d.created_at).sort().at(-1).slice(0, 10), '2026-11-12');
  const cited = INCIDENTS.second.steps.at(-1).claims.map(c => c.replace('record:', ''));
  const written = nextCalls.filter(c => c.tool === 'list_messages').flatMap(c => c.result.items).filter(m => /coupon code is not working at checkout/i.test(m.text));
  assert.deepEqual(new Set(written.map(m => m.id)), new Set(cited));
  assert.equal(new Set(written.map(m => m.email)).size, 4);
});
