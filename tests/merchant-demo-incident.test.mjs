import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gapPct } from '../e1/trigger.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { EXAMPLE, exampleText } from '../scripts/merchant-demo-example.mjs';
import { NO_CHANGE, noChangeText } from '../scripts/merchant-demo-no-change.mjs';
import { PRIVATE } from './fixtures/e1-evidence.mjs';

const committed = readFileSync(EXAMPLE, 'utf8').replace(/\r\n/g, '\n');
const changed = edit => { const raw = JSON.parse(committed); edit(raw); return raw; };
const read = (edit = () => {}) => readIncident(changed(edit));
const RECORDED = { kind: 'recorded', model: 'example-model', recorded_on: '2026-12-20', log_sha256: 'a'.repeat(64) };
const noChange = raw => { raw.proposal = null; raw.branches = { monitor: { ...raw.branches.approve, applied: [] } }; };
// The example as if a simulator had carried each decision out on a recording of it.
const simulated = raw => {
  raw.source = { investigation: RECORDED, consequences: { kind: 'simulated', world_version: 'example-world' } };
  for (const branch of Object.values(raw.branches)) branch.follows = RECORDED.log_sha256;
  const { now } = raw.alert, day = { revenue_paise: 6800000, paid_orders: 34, week_before: { revenue_paise: 10000000, paid_orders: 50 } };
  const placed = id => Date.parse(`${raw.evidence.records.find(r => r.id === `order:${id}`).observations[0].fields.created_at.replace(' ', 'T')}+05:30`) / 1000;
  raw.history = { days: [7, 6, 5, 4, 3, 2, 1].map(back => ({ from: now - back * 86400, to: now - (back - 1) * 86400, ...day })),
    orders: [...Array.from({ length: 34 }, (_, i) => ({ id: 1001 + i, placed_at: now - 86400 + i, paise: 200000, status: 'processing', payment: 'captured' })),
      ...raw.proposal.orders.map(({ id, paise }) => ({ id, placed_at: placed(id), paise, status: 'pending', payment: 'captured' }))] };
  // The follow-up's own week before is the history's first two days.
  if (raw.branches.approve) for (const i of [0, 1]) raw.history.days[i].revenue_paise = raw.branches.approve.windows[i].weeks[0].revenue_paise;
};
const deliveries = raw => raw.evidence.claims.find(c => c.id === 'c4');
const paymentOf = raw => raw.evidence.records.find(r => r.id === 'pay_Example0000001').observations[0].fields;

test('the fictional incident reads as designed, and its committed file is what the evidence code makes', () => {
  assert.equal(exampleText(), committed);
  const { alert, findings, gap, proposal, disclosure } = read();
  assert.deepEqual([alert.gap_paise, proposal.recoverable_paise, gap.unexplained_paise], [3200000, 1200000, 2000000]);
  assert.equal(alert.gap_pct, gapPct({ comparisonPaise: alert.comparison_revenue_paise, dipPaise: alert.dip_revenue_paise }));
  assert.deepEqual(findings.map(f => f.standing), ['confirmed', 'confirmed', 'likely', 'unknown']);
  assert.match(disclosure.investigation, /written by hand\. No AI ran/);
  assert.match(disclosure.consequences, /written by hand/);
  for (const secret of PRIVATE) assert.ok(!committed.includes(secret), secret);
});

test('the no-change incident reads as designed, and its committed file is what the evidence code makes', () => {
  const text = readFileSync(NO_CHANGE, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(noChangeText(), text);
  const { alert, findings, gap, proposal, disclosure, branches: { monitor } } = readIncident(JSON.parse(text));
  assert.deepEqual([alert.gap_pct, gap.unexplained_paise, proposal], [28, alert.gap_paise, null]);
  assert.deepEqual(findings.map(f => f.standing), ['confirmed', 'confirmed', 'confirmed', 'likely', 'unknown']);
  assert.deepEqual([monitor.newly_stuck.orders, monitor.revenue.fixed], [0, 'resolved']);
  assert.match(disclosure.investigation, /written by hand\. No AI ran/);
  assert.equal(disclosure.consequences, 'What follows was written by hand');
  for (const secret of PRIVATE) assert.ok(!text.includes(secret), secret);
});

test('each order has its group at the alert, after the fix and 48 hours later, and an incident with no history has none', () => {
  const { orders, proposal: { orders: fixed }, branches: { approve } } = read(simulated), at = (when, group) => orders.filter(o => o.groups[when] === group).map(o => o.id).sort();
  const ids = list => list.map(o => o.id).sort();
  assert.deepEqual([at('alert', 'stuck'), at('fixed', 'stuck'), at('later', 'stuck')], [ids(fixed), [], ids(approve.newly_stuck.list)]);
  assert.deepEqual([at('alert', 'counted').length, at('fixed', 'counted').length, at('alert', null)], [34, 34 + fixed.length, ids(approve.newly_stuck.list)]);
  assert.equal(read().orders, null);
});

test('what Razorpay took is counted from the paid orders, and its worth is given only with Razorpay’s own total for those hours', () => {
  const total = edit => read(raw => { simulated(raw); edit?.(raw.evidence.claims.find(c => c.report === 'payment_outcomes').working); }).took;
  assert.deepEqual(total(), { payments: 40, paise: 8000000 });
  assert.throws(() => total(w => { w.totals[0] = '₹80,000.01'; }), /Razorpay's total in the evidence is not/);
  for (const edit of [w => { w.filters.push({ key: 'method', value: 'upi' }); }, w => { w.as_of = '2026-12-05 14:00:00'; }, w => { w.periods[0].from = '2026-12-03 13:00:00'; }, w => { w.measure = 'count'; }]) assert.deepEqual(total(edit), { payments: 40, paise: null });
  // A stuck order placed on an earlier day is not in the history, but may be in Razorpay's total, so the two are not compared.
  const older = read(raw => {
    simulated(raw);
    const [{ id }] = raw.proposal.orders;
    raw.evidence.records.find(r => r.id === `order:${id}`).observations.forEach(o => { o.fields.created_at = '2026-12-03 13:00:00'; });
    raw.history.orders = raw.history.orders.filter(o => o.id !== id);
  });
  assert.deepEqual(older.took, { payments: 39, paise: null });
  assert.equal(read().took, null);
});

test('a finding is only as certain as the claim behind it', () => {
  for (const [label, standing] of [['recorded', 'confirmed'], ['calculated', 'confirmed'], ['inferred', 'likely'], ['unchecked', 'unknown'], ['unknown', 'unknown']]) {
    assert.equal(read(raw => { raw.evidence.claims.find(c => c.id === 'c2').label = label; }).findings[0].standing, standing);
  }
});

test('applying the fix and revenue recovering are separate results', () => {
  const { approve, reject } = read().branches;
  assert.deepEqual([approve.changed, approve.recovered_paise, approve.revenue], ['all', 1200000, { fixed: 'uncertain', reason: 'between_thresholds' }]);
  assert.deepEqual([reject.changed, reject.recovered_paise, reject.revenue], ['none', 0, null]);
  assert.deepEqual(approve.windows.map(w => [w.usual_paise, w.below_pct]), [[10000000, 6], [10000000, 18]]);
  const after = paise => read(raw => { raw.branches.approve.windows.forEach(w => { w.revenue_paise = paise; }); }).branches.approve;
  assert.deepEqual([after(9800000).changed, after(9800000).revenue.fixed], ['all', 'resolved']);
  assert.deepEqual([after(7000000).changed, after(7000000).revenue.fixed], ['all', 'reopened']);
  const partly = read(raw => { raw.branches.approve.applied = [1041, 1042]; }).branches.approve;
  assert.deepEqual([partly.changed, partly.recovered_paise], ['some', 400000]);
});

test('repairing the connection can join the fix when a message failed, and adds no rupees', () => {
  const repair = raw => raw.proposal.actions.unshift('repair_connection');
  assert.deepEqual(read(repair).proposal, { ...read().proposal, actions: ['repair_connection', 'mark_orders_paid'], leaves_connection: false });
  // A failed delivery that the investigation cites is enough on its own.
  const cited = (status, created_at = '2026-12-04 09:00:00') => raw => {
    repair(raw);
    deliveries(raw).working.totals = ['0'];
    raw.evidence.records.push({ id: 'evt_Example0000001', kind: 'webhook', related: [], observations: [{ at: '2026-12-04 14:00:00', fields: { status, created_at } }] });
  };
  assert.equal(read(cited('failed')).proposal.recoverable_paise, 1200000);
  assert.throws(() => read(cited('delivered')), /no evidence shows failing/);
  // One that failed two weeks before the drop is no reason.
  assert.throws(() => read(cited('failed', '2026-11-20 09:00:00')), /no evidence shows failing/);
});

test('an incident with no proposal only monitors, and a branch not prepared reads as null', () => {
  const { gap, proposal, branches } = read(noChange);
  assert.equal(proposal, null);
  assert.deepEqual(gap, { explained_paise: 0, untimed_paise: 0, unexplained_paise: 3200000 });
  assert.deepEqual([Object.keys(branches), branches.monitor.changed], [['monitor'], 'none']);
  assert.equal(read(raw => { raw.branches.approve = null; }).branches.approve, null);
});

test('an order counts toward the gap by when its payment was captured, not created', () => {
  const PAY = 'pay_Example0000001', ORDER = 'order_Example0000001', early = '2026-12-03 13:59:00'; // a minute before the dip
  const split = edit => { const { proposal, gap } = read(edit);
    assert.equal(gap.explained_paise + gap.untimed_paise + gap.unexplained_paise, 3200000);
    return [proposal.recoverable_paise, gap.untimed_paise, gap.unexplained_paise]; };
  const events = (...sent) => raw => {
    paymentOf(raw).created_at = early;
    sent.forEach(([event, about, created_at], i) => raw.evidence.records.push({ id: `evt_Example000000${i}`, kind: 'webhook', related: [],
      observations: [{ at: '2026-12-04 14:00:00', fields: { event, about, created_at } }] }));
  };
  const looks = (...seen) => raw => {
    const { observations } = raw.evidence.records.find(r => r.id === PAY), [look] = observations;
    observations.splice(0, 1, ...seen.map(([at, captured]) => ({ ...look, at, fields: { ...look.fields, captured } })));
  };
  assert.deepEqual(split(), [1200000, 0, 2000000]);
  assert.deepEqual(split(raw => { paymentOf(raw).created_at = early; }), [1200000, 150000, 2000000], 'created before, captured at an unknown time');
  assert.deepEqual(split(raw => { delete paymentOf(raw).created_at; }), [1200000, 150000, 2000000], 'no time at all');
  const during = '2026-12-03 14:01:00', before = '2026-12-03 13:59:30';
  for (const [event, about] of [['payment.captured', PAY], ['order.paid', ORDER]]) {
    assert.deepEqual(split(events([event, about, during])), [1200000, 0, 2000000], `${event} says during`);
    assert.deepEqual(split(events([event, about, before])), [1200000, 0, 2150000], `${event} says before`);
  }
  const paidAt = at => split(events(['order.paid', ORDER, at]));
  assert.deepEqual([paidAt('2026-12-03 14:00:00')[2], paidAt('2026-12-04 13:59:59')[2], paidAt('2026-12-04 14:00:00')[2]], [2000000, 2000000, 2150000], 'the window holds its start and not its end');
  for (const sent of [[['payment.authorized', PAY, during]], [['payment.captured', 'pay_Example0000002', during]], [['order.paid', ORDER, during], ['payment.captured', PAY, before]]]) {
    assert.deepEqual(split(events(...sent)), [1200000, 150000, 2000000], `${JSON.stringify(sent)} settles nothing`);
  }
  assert.deepEqual(split(looks(['2026-12-04 16:00:00', true])), [1200000, 150000, 2000000], 'first seen captured after the dip');
  assert.deepEqual(split(looks(['2026-12-04 14:00:00', false], ['2026-12-04 16:00:00', true])), [1200000, 0, 2150000], 'still not captured when the dip ended');
  const lookedDuring = captured => split(raw => { paymentOf(raw).created_at = early; looks(['2026-12-04 09:00:00', captured], ['2026-12-04 14:00:00', true])(raw); });
  assert.deepEqual(lookedDuring(false), [1200000, 0, 2000000], 'seen not captured during the dip, then captured');
  assert.deepEqual(lookedDuring(undefined), [1200000, 150000, 2000000], 'a look that could not read the flag settles nothing');
});

test('a revenue figure for one status is a part of the alert, and may be smaller but never larger', () => {
  const processing = (raw, dip) => {
    raw.evidence.claims.find(c => c.id === 'c1').working.filters.push({ key: 'woocommerce_status', value: 'processing' });
    Object.assign(raw.alert, { dip_revenue_paise: dip, gap_paise: 10000000 - dip, gap_pct: (10000000 - dip) / 100000 });
  };
  assert.equal(read(raw => processing(raw, 7000000)).alert.gap_pct, 30);
  assert.throws(() => read(raw => processing(raw, 1000000)), /not what evidence claim c1 says/);
});

test('an investigation resting on report figures alone is accepted', () => {
  const figuresOnly = raw => {
    noChange(raw);
    raw.steps.shift(); // the traffic step rests on two records
    const claims = raw.evidence.claims.filter(c => c.kind !== 'record').map(c => ({ ...c, context: [] }));
    Object.assign(raw.evidence, { citations: [], records: [], claims });
  };
  assert.equal(read(figuresOnly).evidence.records.length, 0);
});

test('the label follows the kind of data, and each kind carries exactly its own details', () => {
  const { disclosure } = read(simulated);
  assert.equal(disclosure.investigation, 'AI investigation by example-model, recorded 2026-12-20.');
  assert.match(disclosure.consequences, /prepared in a simulator/);
  const investigation = (value, reason) => assert.throws(() => read(raw => { raw.source.investigation = value; }), reason);
  investigation({ ...RECORDED, kind: 'fictional' }, /unknown field model/);
  investigation({ kind: 'recorded' }, /has no model/);
  investigation({ ...RECORDED, log_sha256: 'none' }, /not a sha256/);
  investigation({ ...RECORDED, recorded_on: '2026-02-30' }, /not a date/);
  investigation({ kind: 'live' }, /neither fictional nor recorded/);
});

// Each breaks the valid incident in one way.
const REFUSED = [
  ['another format', raw => { raw.format = 'v0'; }, /format is not/],
  ['a missing part', raw => { delete raw.findings; }, /incident has no findings/],
  ['an unknown part', raw => { raw.grade = 'pass'; }, /unknown field grade/],
  ['a standing someone wrote', raw => { raw.findings[3].standing = 'confirmed'; }, /unknown field standing/],
  ['a total someone wrote', raw => { raw.proposal.recoverable_paise = 1; }, /unknown field recoverable_paise/],
  ['a recovery someone wrote', raw => { raw.branches.approve.revenue = 'resolved'; }, /unknown field revenue/],
  ['a wrong gap', raw => { raw.alert.gap_paise -= 1; }, /gap_paise/],
  ['a wrong percentage', raw => { raw.alert.gap_pct = 33; }, /gap_pct/],
  ['a drop too small to alert', raw => { raw.alert.threshold_pct = 40; }, /threshold/],
  ['a window that is not a day', raw => { raw.alert.dip_window.from += 3600; }, /dip_window/],
  ['a comparison from another day', raw => { raw.alert.comparison_window.from -= 86400; }, /comparison_window/],
  ['withheld evidence', raw => { raw.evidence = { status: 'withheld' }; }, /evidence is withheld/],
  ['no evidence', raw => { raw.evidence = null; }, /evidence is missing/],
  ['revenue the evidence contradicts', raw => { Object.assign(raw.alert, { dip_revenue_paise: 1000000, gap_paise: 9000000, gap_pct: 90 }); }, /not what evidence claim c1 says/],
  ['a share whose whole the alert contradicts', raw => {
    const { working } = raw.evidence.claims.find(c => c.id === 'c1');
    Object.assign(working, { whole: working.filters, filters: [...working.filters, { key: 'woocommerce_status', value: 'processing' }] });
    Object.assign(raw.alert, { dip_revenue_paise: 7000000, gap_paise: 3000000, gap_pct: 30 });
  }, /not what evidence claim c1 says/],
  ['a lost record', raw => { raw.evidence.records = raw.evidence.records.filter(r => r.kind !== 'traffic_day'); }, /names a record that is not there/],
  ['a lost record only a claim names', raw => { raw.evidence.citations.pop(); raw.evidence.records.pop(); }, /evidence claim .* that is not there/],
  ['a record claim emptied of its record', raw => { raw.evidence.claims.at(-1).records = []; }, /evidence claim record:\S+ names a record/],
  ['a record never observed', raw => { raw.evidence.records.at(-1).observations = []; }, /is incomplete/],
  ['a related record that is lost', raw => { raw.evidence.records[0].related.push({ id: 'pay_Lost0000000001', uncertain: false }); }, /is incomplete/],
  ['a lost citation', raw => { raw.evidence.citations.pop(); }, /names a citation that is not there/],
  ['no steps', raw => { raw.steps = []; }, /steps needs 1/],
  ['a step nothing backs', raw => { raw.steps[0].claims = []; }, /traffic claims needs 1/],
  ['a step backed by no known claim', raw => { raw.steps[0].claims = ['c9']; }, /points at no claim c9/],
  ['a step only guesses back', raw => { raw.steps[0].claims = ['cause']; }, /traffic has no record or report/],
  ['a finding backed by no known claim', raw => { raw.findings[0].claim = 'c9'; }, /points at no claim c9/],
  ['an empty finding', raw => { raw.findings[0].text = ' '; }, /has no words/],
  ['a repeated finding', raw => { raw.findings[1].id = raw.findings[0].id; }, /finding id is repeated/],
  ['another kind of fix', raw => { raw.proposal.actions = ['capture_payments']; }, /capture_payments is not one the demo can show/],
  ['a fix that marks nothing paid', raw => { raw.proposal.actions = ['repair_connection']; }, /marks no orders paid/],
  ['the same action twice', raw => { raw.proposal.actions = ['mark_orders_paid', 'mark_orders_paid']; }, /proposal action is repeated/],
  ['a repair nothing shows is needed', raw => { raw.proposal.actions.push('repair_connection'); deliveries(raw).working.totals = ['0']; }, /no evidence shows failing/],
  ['a repair for a month of failures', raw => { raw.proposal.actions.push('repair_connection'); deliveries(raw).working.periods[0].from = '2026-11-04 14:00:00'; }, /no evidence shows failing/],
  ['a repair for last week\'s failures', raw => { raw.proposal.actions.push('repair_connection'); deliveries(raw).working.periods[0].name = 'week_before'; }, /no evidence shows failing/],
  ['an order with no evidence', raw => { raw.proposal.orders[0].id = 9; }, /order 9 has no evidence/],
  ['an order worth something else', raw => { raw.proposal.orders[0].paise += 1; }, /different amount/],
  ['an order already paid', raw => { raw.evidence.records[0].observations[0].fields.status = 'processing'; }, /not pending/],
  ['a payment that failed', raw => { Object.assign(paymentOf(raw), { status: 'failed', captured: false }); }, /no captured payment/],
  ['a payment given back', raw => { paymentOf(raw).refunded_paise = 150000; }, /no captured payment/],
  ['a payment of another amount', raw => { paymentOf(raw).amount_paise = 1; }, /no captured payment/],
  ['a payment not surely its own', raw => { raw.evidence.records[0].related[0].uncertain = true; }, /no captured payment/],
  ['an order number as text', raw => { raw.proposal.orders.push({ id: '1041', paise: 150000 }); }, /not an order number/],
  ['an order proposed twice', raw => { raw.proposal.orders[1] = raw.proposal.orders[0]; }, /proposal order is repeated/],
  ['no rejection branch', raw => { delete raw.branches.reject; }, /branches has no reject/],
  ['approval with nothing proposed', raw => { raw.proposal = null; }, /branches has no monitor/],
  ['a rejection that changes orders', raw => { raw.branches.reject.applied = [1041]; }, /nobody approved/],
  ['a rejection with a follow-up', raw => { raw.branches.reject.windows = raw.branches.approve.windows; }, /closes the incident/],
  ['a change nobody proposed', raw => { raw.branches.approve.applied.push(7); }, /order 7, which was not proposed/],
  ['a branch of another recording', raw => { simulated(raw); raw.branches.reject.follows = 'b'.repeat(64); }, /reject does not follow this incident's recording/],
  ['a simulated branch that names no recording', raw => { simulated(raw); raw.branches.approve.follows = null; }, /approve does not follow/],
  ['a handwritten branch that names a recording', raw => { raw.source.investigation = RECORDED; raw.branches.approve.follows = RECORDED.log_sha256; }, /approve does not follow/],
  ['simulated branches with no recording', raw => { simulated(raw); raw.source.investigation = { kind: 'fictional' }; }, /no recording for them to follow/],
  ['a branch silent on the connection', raw => { delete raw.branches.approve.connection_repaired; }, /has no connection_repaired/],
  ['a connection neither repaired nor not', raw => { raw.branches.approve.connection_repaired = null; }, /does not say whether/],
  ['a repair nobody proposed', raw => { raw.branches.approve.connection_repaired = true; }, /nobody approved repairing/],
  ['a rejection that repairs', raw => { raw.proposal.actions.push('repair_connection'); raw.branches.reject.connection_repaired = true; }, /reject repairs a connection/],
  ['a follow-up silent on new stuck orders', raw => { raw.branches.approve.newly_stuck = null; }, /does not say how many new orders got stuck/],
  ['new stuck orders nobody looked for', raw => { raw.branches.reject.newly_stuck = []; }, /with no follow-up/],
  ['a count of new stuck orders someone wrote', raw => { raw.branches.approve.newly_stuck = { orders: 4, paise: 800000 }; }, /newly_stuck needs 0 or more/],
  ['a new stuck order worth nothing', raw => { raw.branches.approve.newly_stuck[0].paise = 0; }, /order 1051 has no number, time or worth/],
  ['a new stuck order counted twice', raw => { raw.branches.approve.newly_stuck[1].id = 1051; }, /newly_stuck order is repeated/],
  ['a new stuck order that was in the proposal', raw => { raw.branches.approve.newly_stuck[0].id = 1041; }, /order 1041 as newly stuck, but it was stuck at the alert/],
  ['a new stuck order from after the follow-up', raw => { raw.branches.approve.newly_stuck.at(-1).placed_at += 7 * 86400; }, /stuck before it was placed/],
  ['no word on the history', raw => { delete raw.history; }, /has no history/],
  ['one follow-up window', raw => { raw.branches.approve.windows.pop(); }, /two follow-up windows/],
  ['a follow-up before the alert', raw => { raw.branches.approve.windows.forEach(w => { w.from -= 86400; w.to -= 86400; }); }, /within a day of the alert/],
  ['a follow-up a month later', raw => { raw.branches.approve.windows.forEach(w => { w.from += 28 * 86400; w.to += 28 * 86400; }); }, /within a day of the alert/],
  ['an earlier week at other hours', raw => { raw.branches.approve.windows[0].weeks[0].from += 3600; }, /earlier week/],
  ['more recovered than earned', raw => { raw.branches.approve.windows[0].revenue_paise = 1; }, /recovers more/],
];
for (const [name, edit, reason] of REFUSED) test(`refused: ${name}`, () => assert.throws(() => read(edit), reason));
