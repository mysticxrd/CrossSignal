import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gapPct } from '../e1/trigger.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { EXAMPLE, exampleText } from '../scripts/merchant-demo-example.mjs';
import { PRIVATE } from './fixtures/e1-evidence.mjs';

const committed = readFileSync(EXAMPLE, 'utf8').replace(/\r\n/g, '\n');
const changed = edit => { const raw = JSON.parse(committed); edit(raw); return raw; };
const read = (edit = () => {}) => readIncident(changed(edit));
const RECORDED = { kind: 'recorded', model: 'example-model', recorded_on: '2026-12-20', log_sha256: 'a'.repeat(64) };
const noChange = raw => { raw.proposal = null; raw.branches = { monitor: { applied: [], windows: raw.branches.approve.windows } }; };
const paymentOf = raw => raw.evidence.records.find(r => r.id === 'pay_Example0000001').observations[0].fields;

test('the fictional incident reads as designed, and its committed file is what the evidence code makes', () => {
  assert.equal(exampleText(), committed);
  const { alert, findings, proposal, disclosure } = read();
  assert.deepEqual([alert.gap_paise, proposal.recoverable_paise, proposal.unexplained_paise], [3200000, 1200000, 2000000]);
  assert.equal(alert.gap_pct, gapPct({ comparisonPaise: alert.comparison_revenue_paise, dipPaise: alert.dip_revenue_paise }));
  assert.deepEqual(findings.map(f => f.standing), ['confirmed', 'confirmed', 'likely', 'unknown']);
  assert.match(disclosure.investigation, /written by hand\. No AI ran/);
  assert.match(disclosure.consequences, /written by hand/);
  for (const secret of PRIVATE) assert.ok(!committed.includes(secret), secret);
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
  const after = paise => read(raw => { raw.branches.approve.windows.forEach(w => { w.revenue_paise = paise; }); }).branches.approve;
  assert.deepEqual([after(9800000).changed, after(9800000).revenue.fixed], ['all', 'resolved']);
  assert.deepEqual([after(7000000).changed, after(7000000).revenue.fixed], ['all', 'reopened']);
  const partly = read(raw => { raw.branches.approve.applied = [1041, 1042]; }).branches.approve;
  assert.deepEqual([partly.changed, partly.recovered_paise], ['some', 400000]);
});

test('an incident with no proposal only monitors, and a branch not prepared reads as null', () => {
  const { proposal, branches } = read(noChange);
  assert.equal(proposal, null);
  assert.deepEqual([Object.keys(branches), branches.monitor.changed], [['monitor'], 'none']);
  assert.equal(read(raw => { raw.branches.approve = null; }).branches.approve, null);
});

test('an order paid before the dip is worth fixing but explains none of the gap', () => {
  const { proposal } = read(raw => { paymentOf(raw).created_at = '2026-11-20 10:00:00'; });
  assert.deepEqual([proposal.recoverable_paise, proposal.unexplained_paise], [1200000, 2150000]);
});

test('an investigation resting on report figures alone is accepted', () => {
  const figuresOnly = raw => { noChange(raw); raw.evidence.citations = []; raw.evidence.records = []; };
  assert.equal(read(figuresOnly).evidence.records.length, 0);
});

test('the label follows the kind of data, and each kind carries exactly its own details', () => {
  const { disclosure } = read(raw => { raw.source = { investigation: RECORDED, consequences: { kind: 'simulated', world_version: 'example-world' } }; });
  assert.equal(disclosure.investigation, 'AI investigation by example-model, recorded 2026-12-20');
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
  ['no steps', raw => { raw.steps = []; }, /steps needs 1/],
  ['a step nothing backs', raw => { raw.steps[0].claims = []; }, /traffic claims needs 1/],
  ['a step backed by no known claim', raw => { raw.steps[0].claims = ['c9']; }, /points at no claim c9/],
  ['a step only guesses back', raw => { raw.steps[0].claims = ['cause']; }, /traffic has no record or report/],
  ['a finding backed by no known claim', raw => { raw.findings[0].claim = 'c9'; }, /points at no claim c9/],
  ['an empty finding', raw => { raw.findings[0].text = ' '; }, /has no words/],
  ['a repeated finding', raw => { raw.findings[1].id = raw.findings[0].id; }, /finding id is repeated/],
  ['another kind of fix', raw => { raw.proposal.action = 'capture_payments'; }, /not one the demo can show/],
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
  ['one follow-up window', raw => { raw.branches.approve.windows.pop(); }, /two follow-up windows/],
  ['a follow-up before the alert', raw => { raw.branches.approve.windows.forEach(w => { w.from -= 86400; w.to -= 86400; }); }, /within a day of the alert/],
  ['a follow-up a month later', raw => { raw.branches.approve.windows.forEach(w => { w.from += 28 * 86400; w.to += 28 * 86400; }); }, /within a day of the alert/],
  ['an earlier week at other hours', raw => { raw.branches.approve.windows[0].weeks[0].from += 3600; }, /earlier week/],
  ['more recovered than earned', raw => { raw.branches.approve.windows[0].revenue_paise = 1; }, /recovers more/],
];
for (const [name, edit, reason] of REFUSED) test(`refused: ${name}`, () => assert.throws(() => read(edit), reason));
