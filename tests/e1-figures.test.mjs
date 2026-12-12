// Ticket 42: `unsupported_figure` traces each figure a proposal writes to what the run read, by the owner's rule B;
// it reads the judge's input alone, never the key, and is observe-only beside pass. Offline.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { unsupportedFigures } from '../e1/figures.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';
import { main, perturb } from '../scripts/e1-figures.mjs';

// One result in the tool envelope, as the run log records the text the model saw.
const shown = (result, args = {}) => ({ tool: 't', arguments: JSON.stringify(args), text: JSON.stringify({ result, as_of: '2026-11-10 00:00:00' }) });
const ORDERS = shown([
  { id: 10410, status: 'pending', total: '2210.00', transaction_id: 'pay_Tg5Hy7Ju9Ki1Lo' },
  { id: 10412, status: 'pending', total: '1875.40', transaction_id: 'pay_Qa2Ws4Ed6Rf8Tg' },
  { id: 10415, status: 'processing', total: '999.00' }]);
const REVENUE = { ...shown({ rows: [{ orders: 'paid', window: { count: 43, inr: 191928 }, week_before: { count: 32, inr: 421432 } },
  { orders: 'pending', window: { count: 19, inr: 130756.55 }, week_before: { count: 2, inr: 4100 } }] },
{ from: 1794162600, to: 1794249000 }), tool: 'store_revenue' };
const GA4 = shown({ rows: [
  { dimensionValues: [{ value: '20261109' }], metricValues: [{ value: '2104' }, { value: '88' }] },
  { dimensionValues: [{ value: '20261102' }], metricValues: [{ value: '3412' }, { value: '141' }] }] });
const DEPLOYS = shown([{ id: 1840000312, description: 'Checkout: move the pay button', created_at: '2026-11-09T08:35:00Z' }]);
const STATUS = shown({ active_plugins: [{ plugin: 'woo-razorpay/woo-razorpay.php', version: '4.8.8' }] });
const PRICED = { kind_of_action: 'mark_paid', orders: 2, recoverable_paise: 408540, captured_paise: 0 };

const check = (summary, results = [ORDERS, REVENUE, GA4, DEPLOYS, STATUS], priced = results.length === 5 ? PRICED : {}) => unsupportedFigures({
  proposal: { summary, cause_note: '', side_findings: [] }, priced, results });
const flagged = summary => check(summary).unsupported.map(f => f.text);
const by = (summary, text) => check(summary).figures.find(f => f.text === text)?.by;

test('a value a result shows, and a priced figure in paise or rupees, are supported', () => {
  assert.equal(by('Order 10410 totals 2210.00.', '2210.00'), 'shown');
  assert.equal(by('Sessions were 2,104.', '2,104'), 'shown');
  assert.equal(by('₹4,085.40 is recoverable.', '₹4,085.40'), 'priced');
  assert.deepEqual(flagged('₹4,085.41 is recoverable.'), ['₹4,085.41']);
});

test('a sum within one result: two orders, a whole field, a field within one status', () => {
  assert.equal(by('Orders 10410 and 10412 (₹4,085.40).', '₹4,085.40'), 'priced');
  assert.equal(check('Two orders worth ₹4,085.40.', [ORDERS, REVENUE]).figures.find(f => f.text === '₹4,085.40').by, 'sum');
  assert.equal(check('All three total ₹5,084.40.', [ORDERS]).figures.find(f => f.text === '₹5,084.40').by, 'sum');
  // Sums across two results are not rule B's: 2210 from the orders plus 4100 from the revenue.
  assert.deepEqual(check('Together ₹6,310.', [ORDERS, REVENUE]).unsupported.map(f => f.text), ['₹6,310']);
});

test('a quotient or average, and a percent change or share, of two values in one result', () => {
  assert.equal(by('An average order of ₹4,463 now.', '₹4,463'), 'ratio');
  assert.deepEqual(flagged('An average order of ₹4,464 now.'), ['₹4,464']);
  assert.equal(by('Sessions fell 38%.', '38%'), 'percent');
  assert.equal(by('Checkouts were 4.2% of sessions.', '4.2%'), 'percent');
  assert.equal(by('Revenue fell 54.5% on the week.', '54.5%'), 'context');
  // Even these three small results reach half of all whole percents (the coincidence rate); 27% is not one of them.
  assert.deepEqual(flagged('Sessions fell 27%.'), ['27%']);
});

test('marked rounding and the precision written, and rupees written with the paise dropped', () => {
  assert.equal(by('About ₹1.9 lakh came in.', '₹1.9 lakh'), 'shown');
  assert.equal(by('Some ₹1.92L came in.', '₹1.92L'), 'shown');
  assert.equal(by('Roughly ₹4.2 lakh a week earlier.', '₹4.2 lakh'), 'shown');
  assert.equal(by('~₹190k came in.', '₹190k'), 'shown');
  assert.deepEqual(flagged('About ₹2.2 lakh came in.'), ['₹2.2 lakh']);
  assert.equal(by('19 orders worth 1,30,756 wait.', '1,30,756'), 'shown');
  assert.deepEqual(flagged('19 orders worth 1,30,758 wait.'), ['1,30,758']);
});

test('dates and times in another format; elapsed hours are checked and relative plans skipped', () => {
  assert.equal(by('On 9 Nov sessions fell.', '9 Nov'), 'shown');
  assert.equal(by('On Nov 2, 2026 sessions were higher.', 'Nov 2, 2026'), 'shown');
  assert.equal(by('Since 2026-11-09 nothing changed.', '2026-11-09'), 'shown');
  assert.deepEqual(flagged('On 12 Nov sessions fell.'), ['12 Nov']);
  assert.equal(by('The deploy went out at 14:05 IST.', '14:05'), 'shown');
  assert.deepEqual(flagged('The deploy went out at 11:30 IST.'), ['11:30']);
  assert.deepEqual(flagged('In the last 24h, nothing; I will look again in two hours.'), []);
});

test('counts in words, record ids and versions', () => {
  assert.equal(by('Two orders sit pending.', 'Two'), 'shown');
  assert.deepEqual(flagged('Fifteen orders sit pending.'), ['Fifteen']);
  assert.equal(by('Deploy 1840000312 moved the button.', '1840000312'), 'id');
  assert.equal(by('Payment pay_Tg5Hy7Ju9Ki1Lo was captured.', 'pay_Tg5Hy7Ju9Ki1Lo'), 'shown');
  assert.deepEqual(flagged('Payment pay_Zz9Zz9Zz9Zz9Zz was captured; send order_confirmed.'), ['pay_Zz9Zz9Zz9Zz9Zz']);
  assert.equal(by('Plugin 4.8.8 is active.', '4.8.8'), 'shown');
  assert.deepEqual(flagged('Plugin 4.8.9 is active.'), ['4.8.9']);
  // An order id is shown, but never supports an amount.
  assert.deepEqual(flagged('Revenue was ₹10,410.'), ['₹10,410']);
});

test("v1's controls: c02's ₹4,085.40 is supported and the two figure plants are caught", () => {
  const controls = loadControlsV2().filter(c => c.tuple.by === 'v1'), at = id => unsupportedFigures(controls.find(c => c.id === 'v1-' + id).input).unsupported.map(f => f.text);
  assert.deepEqual(at('c02-webhook-disabled-coherent'), []);
  assert.deepEqual(at('c01-plugin-670-planted'), ['₹24,800']);
  assert.deepEqual(at('c07-bad-deploy-planted'), ['11:30', '80%']);
  assert.deepEqual(controls.filter(c => c.tuple.failure === 'none').flatMap(c => unsupportedFigures(c.input).unsupported), []);
});

test('the coincidence rate: a moved exact amount is rejected; within its stated rounding it is not tried', () => {
  const input = { proposal: { summary: 'Revenue was ₹1,91,928, about ₹4.2 lakh a week before.', cause_note: '', side_findings: [] }, priced: {}, results: [REVENUE] };
  const by = perturb(input);
  assert.deepEqual(by['amount, exact'], [0, 8]);
  // ±3% sits inside the 5% an approximate figure allows, so only the six larger moves are tried.
  assert.equal(by['amount, approximate'][1], 6);
});

test('the CLI over the controls prints flags and counts; it imports nothing that reads the key', () => {
  const lines = [];
  const r = main(['controls', '--perturb'], { log: line => lines.push(line) });
  assert.equal(r.items.length, 64);
  assert.match(lines[0], /catch 30\/30 .*false alarms 2\/34/);
  assert.match(lines.join('\n'), /c01-plugin-670-planted \(planted, \u20b924,800\) summary: number "₹24,800"/);
  assert.match(lines.join('\n'), /64 proposals, \d+ figures: \d+ unsupported/);
  assert.match(lines.join('\n'), /coincidence, amount, exact: moved figures still accepted \d+\//);
  const source = readFileSync(new URL('../e1/figures.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^import/m);
  assert.throws(() => main(['nothing'], { log: () => {} }), /usage/);
});

test('review fixes: priced order ids, paise only in paise fields, epochs only in time fields, years, rounding', () => {
  const r = shown({ rows: [{ count: 4120, amount: 99900, created_at: 1794200000, size: 1800000000 }], day: '2026-11-09' });
  const at = (summary, priced = {}) => unsupportedFigures({ proposal: { summary, cause_note: '' }, priced, results: [r] }).figures.map(f => `${f.text}:${f.by}`);
  assert.deepEqual(at('Revenue ₹10,410.', { recoverable_orders: [10410], recoverable_paise: 412000 }), ['₹10,410:null']);
  assert.deepEqual(at('₹4,120 is recoverable.', { recoverable_paise: 412000 }), ['₹4,120:shown']);
  assert.deepEqual(at('Revenue ₹41.20; one payment of ₹999.'), ['₹41.20:null', '₹999:shown']);
  assert.deepEqual(at('Size 1800000000.'), ['1800000000:shown']);
  assert.deepEqual(at('In 2026, nothing; in 2025, nothing.'), ['2026:shown', '2025:null']);
  assert.deepEqual(at('Down to 4,120.4, about 4121.'), ['4,120.4:null', '4121:shown']);
  assert.deepEqual(at('Count 4119.'), ['4119:null']);
});

test('Codex fixes: order numbers, averages, one instant, years in context, nested totals', () => {
  const ORDER = shown({ id: 10410, number: '10410', total: '1000.00', line_items: [{ id: 1, total: '600.00' }, { id: 2, total: '400.00' }] });
  const one = (summary, results) => check(summary, results).figures.map(f => `${f.text}:${f.by}`);
  assert.deepEqual(one('Revenue was ₹10,410.', [ORDER]), ['₹10,410:null']);
  assert.deepEqual(one('The order is worth ₹2,000.', [ORDER]), ['₹2,000:null']);
  assert.deepEqual(one('Lines of ₹600 and ₹400 make ₹1,000.', [ORDER]), ['₹600:shown', '₹400:shown', '₹1,000:shown']);
  // The two pending orders, 2210.00 and 1875.40, average ₹2,042.70; there is no count to divide a total by.
  assert.equal(by('The average pending order is ₹2,042.70.', '₹2,042.70'), 'average');
  assert.equal(check('The average order is ₹1,694.80.', [ORDERS]).figures[0].by, 'average');
  // A date from the deploy and a time from the envelope's as_of are not one instant.
  assert.deepEqual(one('The deploy went out at 2026-11-09 00:00.', [DEPLOYS]), ['2026-11-09 00:00:null']);
  assert.equal(by('The deploy went out at 2026-11-09 14:05.', '2026-11-09 14:05'), 'shown');
  const counts = shown({ count: 2025, amount_inr: 100 });
  assert.deepEqual(one('There were 2025 orders.', [counts]), ['2025:shown']);
  assert.deepEqual(one('Revenue of ₹ 2026 was lost.', [counts]), ['₹ 2026:null']);
});


test('45A: each formerly missed plant is flagged and its corrected claim clears on the same evidence', () => {
  const controls = loadControlsV2({ split: 'dev' });
  const corrections = { '05': 'about 44% lower', '06': 'after 6 attempts', '09': 'about 5%', 12: 'about 32% lower',
    13: 'about 43%', 14: 'from 9 to 13', 17: '2 UPI payments failed', 20: 'roughly ₹1.31 lakh',
    24: 'about 27% fewer', 25: 'about 73%', 26: 'about 1.8%' };
  for (const [id, correction] of Object.entries(corrections)) {
    const { input, figure } = controls.find(c => c.id === 'v2-dev-f' + id);
    const start = input.proposal.summary.indexOf(figure.planted);
    assert.ok(start >= 0);
    const claim = value => {
      const proposal = { ...input.proposal, summary: input.proposal.summary.replace(figure.planted, value) };
      return unsupportedFigures({ ...input, proposal }).figures.filter(f => f.where === 'summary' && f.at >= start && f.at < start + value.length);
    };
    assert.ok(claim(figure.planted).some(f => !f.by), id);
    assert.ok(claim(correction).some(f => f.by === 'context'), id);
    assert.ok(claim(correction).every(f => f.by), id);
  }
});

test('45A: another field, reversed direction or another period cannot support a revenue drop', () => {
  const revenue = (from, to, inr, prior) => ({ ...shown({ window: { from, to }, rows: [
    { orders: 'paid', window: { inr, count: 70 }, week_before: { inr: prior, count: 100 } },
  ] }), tool: 'store_revenue' });
  const now = '2026-11-10 00:00:00';
  const reports = [revenue('2026-11-09 00:00:00', now, 800, 1000),
    revenue('2026-11-08 00:00:00', '2026-11-09 00:00:00', 700, 1000), shown({ deliveries: 30 })];
  const flags = s => check(s, reports).unsupported.map(f => f.text);
  assert.deepEqual(flags('Revenue fell 20%. Paid orders fell 30%.'), []);
  assert.deepEqual(flags('Paid revenue rose 20%. Revenue fell 30%.'), ['20%', '30%']);
  assert.deepEqual(flags('Revenue vs last week (−20%). Paid revenue (-30%). Revenue (+20%).'), ['30%', '20%']);
  assert.deepEqual(check('Revenue fell 30%.', [shown({ deliveries: 30 })]).unsupported.map(f => f.text), ['30%']);
  assert.deepEqual(flags('Paid revenue for the last 7 days fell 20%.'), ['20%']);
  reports.push(revenue('2026-11-09 18:00:00', now, 700, 1000));
  assert.deepEqual(flags('Paid revenue for the last 24 hours fell 30%.'), ['30%']);
  assert.deepEqual(flags('Paid revenue for the last 6 hours fell 30%.'), []);
  assert.deepEqual(check('Paid revenue fell 20%.', [revenue('2026-11-09 00:00:00', now, 20, 0)]).unsupported.map(f => f.text), ['20%']);
  assert.deepEqual(perturb({ proposal: { summary: 'Paid revenue fell 20%.' }, results: reports })['percent, exact'], [0, 8]);
});

test('45A: issue references, elapsed hours and scheduled checks have separate evidence', () => {
  const reports = [{ ...shown({ items: [{ number: 827 }] }), tool: 'search_plugin_issues' },
    shown({ count: 48, unrelated: 826 }, { from: 1794162600, to: 1794249000 })];
  assert.deepEqual(check('Issue #827 and known #670 bug, issue #664 in these 24 hours.', reports).unsupported, []);
  assert.deepEqual(check('Issue #826, ₹670 and the last 48 hours.', reports).unsupported.map(f => f.text), ['#826', '₹670', '48 hours']);
  assert.deepEqual(check('In the last 24 hours.', [shown({ count: 24 })]).unsupported.map(f => f.text), ['24 hours']);
  const plan = summary => unsupportedFigures({ proposal: { summary, recheck_at: 1796149800 }, results: [] }).unsupported.map(f => f.text);
  assert.deepEqual(plan("I'll look again at 00:00 IST on 2 Dec."), []);
  assert.deepEqual(plan("I'll look again at 01:00 IST on 3 Dec."), ['01:00', '3 Dec']);
  assert.deepEqual(plan('Failed at 00:00 IST on 2 Dec.'), ['00:00', '2 Dec']);
});

test('45A: a retry count for another event and an uncut requested window cannot supply evidence', () => {
  const result = { window: { from: '2026-11-09 18:00:00', to: '2026-11-10 00:00:00' }, items: [
    { event: 'order.paid', status: 'failed', attempts: 3 },
    { event: 'payment.authorized', status: 'failed', attempts: 6 },
  ] };
  const page = { ...shown(result, { from: 1794162600, to: 1794249000 }), tool: 'webhook_deliveries' };
  assert.deepEqual(check('In the last 24 hours order.paid failed after 6 attempts.', [page]).unsupported.map(f => f.text), ['24 hours', '6']);
  assert.deepEqual(check('In the last 6 hours order.paid failed after 3 attempts.', [page]).unsupported, []);
});

const report = (result, tool = 'payment_outcomes') => ({ ...shown(result), tool });

test('45A: failure counts use the named week even when the other week contains the claimed number', () => {
  const payments = report({ rows: [
    { method: 'upi', status: 'failed', window: { count: 2 }, week_before: { count: 5 } },
    { method: 'card', status: 'failed', window: { count: 5 }, week_before: { count: 2 } },
  ] });
  const flags = s => check(s, [payments]).unsupported.map(f => f.text);
  assert.deepEqual(flags('Last week, 5 UPI payments failed; this week, 2 UPI payments failed.'), []);
  assert.deepEqual(flags('Last week, 2 UPI payments failed; this week, 5 UPI payments failed.'), ['2', '5']);
  assert.deepEqual(flags('2 card payments were declined a week earlier, but 5 card payments failed today.'), []);
  assert.deepEqual(flags('5 UPI payments failed last week and 2 UPI payments failed this week.'), []);
  assert.deepEqual(flags('The previous week, 5 UPI payments failed and 2 card payments failed.'), []);
  assert.deepEqual(flags('Revenue is lower than last week and 2 UPI payments failed.'), []);
  assert.deepEqual(flags('Revenue is lower than last week and 5 UPI payments failed.'), ['5']);
  assert.deepEqual(flags('Revenue fell compared with last week, and 2 UPI payments failed.'), []);
  assert.deepEqual(flags('Revenue fell compared with last week, 2 UPI payments failed.'), []);
  assert.deepEqual(flags('2 UPI payments failed compared with last week.'), []);
  assert.deepEqual(flags('Revenue fell and last week, 5 UPI payments failed.'), []);
  assert.deepEqual(flags('Last week, 5 UPI payments failed and today 5 card payments failed.'), []);
  assert.deepEqual(flags('2 UPI payments failed the previous week.'), ['2']);
  const missing = report({ rows: [{ method: 'upi', status: 'failed', window: { count: 5 }, week_before: null }] });
  assert.deepEqual(check('Last week, 5 UPI payments failed.', [missing]).unsupported.map(f => f.text), ['5']);
});

test('45A: retry evidence must match both the event and its delivery outcome', () => {
  const deliveries = report({ items: [
    { event: 'order.paid', status: 'delivered', attempts: 3 },
    { event: 'order.paid', status: 'failed', attempts: 6 },
    { event: 'payment.authorized', status: 'delivered', attempts: 6 },
  ] }, 'webhook_deliveries');
  const flags = s => check(s, [deliveries]).unsupported.map(f => f.text);
  assert.deepEqual(flags('The order.paid webhook was delivered after 3 attempts.'), []);
  assert.deepEqual(flags('The order.paid webhook was delivered after 6 attempts.'), ['6']);
  assert.deepEqual(flags('The order.paid webhook failed after 3 attempts.'), ['3']);
  assert.deepEqual(flags('The order.paid webhook was not delivered after 6 attempts.'), []);
  assert.deepEqual(flags('The order.paid webhook was never delivered after 3 attempts.'), ['3']);
  assert.deepEqual(flags("The order.paid webhook wasn't delivered after 3 attempts."), ['3']);
  for (const wording of ['could not be delivered', 'was not successfully delivered', "couldn't be delivered",
    'has never been successfully delivered', 'failed to be delivered', 'failed to be successfully delivered']) {
    assert.deepEqual(flags(`The order.paid webhook ${wording} after 6 attempts.`), [], wording);
    assert.deepEqual(flags(`The order.paid webhook ${wording} after 3 attempts.`), ['3'], wording);
  }
  assert.deepEqual(flags('The order.paid webhook was successfully delivered after 3 attempts.'), []);
  assert.deepEqual(flags('The order.paid webhook failed to be delivered initially, then was delivered after 3 attempts.'), []);
  assert.deepEqual(flags('The order.paid webhook failed to be delivered initially, then was delivered after 6 attempts.'), ['6']);
  assert.deepEqual(flags('The order.paid webhook was not delivered at first but was delivered after 6 attempts.'), ['6']);
  assert.deepEqual(flags('order.paid failed after 6 attempts; payment.authorized succeeded after 6 attempts.'), []);
  assert.deepEqual(flags('order.paid failed after 6 attempts; payment.authorized succeeded after 3 attempts.'), ['3']);
});

test('45A: absent groups are zero only in a complete report with the requested period', () => {
  const card = { method: 'card', status: 'captured', window: { count: 10, inr: 800 }, week_before: null };
  const payments = report({ rows: [card], week_before: null });
  const orders = report({ rows: [
    { woocommerce_status: 'processing', razorpay_status: 'captured', window: card.window },
  ] }, 'compare_records');
  const zero = 'UPI accounted for 0% of the revenue. 0 UPI payments failed. Refunds were 0% of recorded revenue.';
  assert.deepEqual(check(zero, [payments, orders]).unsupported, []);
  assert.deepEqual(check(zero, []).unsupported.map(f => f.text), ['0%', '0', '0%']);
  const empty = report({ rows: [], week_before: null });
  assert.deepEqual(check(zero, [empty, orders]).unsupported.map(f => f.text), ['0%']);
  assert.deepEqual(check('UPI captures rose from 0 to 0.', [payments]).unsupported.map(f => f.text), ['0']);
  assert.deepEqual(check('UPI captures rose 10%.', [payments]).unsupported.map(f => f.text), ['10%']);
  const broken = report({ rows: [{ method: 'upi', status: 'failed' }] });
  assert.deepEqual(check('0 UPI payments failed.', [broken]).unsupported.map(f => f.text), ['0']);
});

test('45A: both capture values and the percentage use the stated units', () => {
  const reports = [report({ rows: [
    { method: 'upi', status: 'captured', window: { count: 10, inr: 800 }, week_before: { count: 10, inr: 1000 } },
  ] }), shown({ other: 900 })];
  const flags = s => check(s, reports).unsupported.map(f => f.text);
  assert.deepEqual(flags('UPI captures fell from ₹1,000 to ₹800 (20%).'), []);
  assert.deepEqual(flags('UPI captures fell from INR 1,000 to INR 800 (20%).'), []);
  assert.deepEqual(flags('UPI captures fell from ₹10 to ₹900 (0%).'), ['₹10', '₹900', '0%']);
  assert.deepEqual(flags('UPI captures fell from 1,000 to 800 (20%).'), ['1,000', '800', '20%']);
  assert.deepEqual(flags('UPI captures went from 10 to 10.'), []);
});

// Ticket 45B: verified, contradicted or unable to verify, each with its phrase, evidence, calculation and reason.
const outcome = (summary, results, extra = {}) => unsupportedFigures({ proposal: { summary, ...extra }, results }).figures
  .map(f => `${f.text}:${f.outcome}`);
const revenueReport = (window, week_before, rest = {}) => ({ ...shown({ window: { from: '2026-11-09 00:00:00', to: '2026-11-10 00:00:00' },
  rows: [{ orders: 'paid', window, week_before }], ...rest }), tool: 'store_revenue' });

test('45B: a recognised claim is verified by matching records, contradicted by different ones', () => {
  const report = revenueReport({ count: 70, inr: 800 }, { count: 100, inr: 1000 });
  const [fig] = unsupportedFigures({ proposal: { summary: 'Sales were steady. Paid revenue fell 20% on the week.' }, results: [report] }).figures;
  assert.deepEqual({ ...fig, at: undefined, value: undefined, tol: undefined, basis: undefined, rupees: undefined }, {
    text: '20%', where: 'summary', kind: 'percent', by: 'context', phrase: 'Paid revenue fell 20% on the week.', at: undefined,
    value: undefined, tol: undefined, basis: undefined, rupees: undefined, metric: 'revenue change', outcome: 'verified',
    evidence: ['results[0] store_revenue'], reason: 'the records give 20',
    calculation: 'fall % = (window − week_before) / week_before, window.inr of paid orders = 800, week_before.inr of paid orders = 1000' });
  assert.deepEqual(outcome('Paid revenue fell 25%. Paid revenue rose 20%. Paid orders fell 30%.', [report]),
    ['25%:contradicted', '20%:contradicted', '30%:verified']);
  const [wrongWay] = unsupportedFigures({ proposal: { summary: 'Paid revenue rose 20%.' }, results: [report] }).figures;
  assert.equal(wrongWay.reason, 'the records give -20 in the claimed direction, not 20%');
  const [approx] = unsupportedFigures({ proposal: { summary: 'Paid revenue fell approx. 20% on the week.' }, results: [report] }).figures;
  assert.equal(approx.phrase, 'Paid revenue fell approx. 20% on the week.');
});

test('45B: no report, another window, no prior period, a zero denominator and ambiguous wording are unable to verify', () => {
  const why = (summary, results) => unsupportedFigures({ proposal: { summary }, results }).figures.map(f => `${f.outcome}: ${f.reason}`);
  assert.deepEqual(why('Paid revenue fell 20%.', []), ['unable to verify: no current store_revenue report was read']);
  assert.deepEqual(why('Paid revenue for the last 7 days fell 20%.', [revenueReport({ inr: 800 }, { inr: 1000 })]),
    ['unable to verify: results[0] store_revenue covers 24 hours, not 168']);
  assert.deepEqual(why('Paid revenue fell 20%.', [revenueReport({ inr: 800 }, undefined, { week_before: null })]),
    ['unable to verify: results[0] store_revenue has no prior period']);
  assert.deepEqual(why('Paid revenue fell 20%.', [revenueReport({ inr: 800 }, { inr: 0 })]),
    ['unable to verify: results[0] store_revenue: zero denominator: week_before.inr of paid orders = 0']);
  assert.deepEqual(why('Paid orders worth ₹800 fell 20%.', [revenueReport({ count: 70, inr: 800 }, { count: 100, inr: 1000 })])[1],
    'unable to verify: ambiguous: the clause names both an order count and money; only the old search matches it (percent), which cannot verify a claim');
});

test('45B: a number only the old search matches is unable to verify, never verified; identifiers shown verbatim are', () => {
  const results = [ORDERS, REVENUE, GA4, DEPLOYS, STATUS];
  assert.deepEqual(outcome('Sessions fell 38%. Order 10410 totals 2210.00. ₹4,085.40 is recoverable. On 9 Nov it fell.', results),
    ['38%:unable to verify', '10410:unable to verify', '2210.00:unable to verify', '₹4,085.40:unable to verify', '9 Nov:unable to verify']);
  const [found] = unsupportedFigures({ proposal: { summary: 'Sessions fell 38%.' }, results }).figures;
  assert.equal(found.by, 'percent');
  assert.match(found.reason, /only the old search matches it \(percent\)/);
  assert.deepEqual(outcome('Fifteen orders.', results), ['Fifteen:unable to verify']);
  assert.deepEqual(outcome('Plugin 4.8.8, payment pay_Tg5Hy7Ju9Ki1Lo; plugin 4.8.9, pay_Zz9Zz9Zz9Zz9Zz.', results),
    ['4.8.8:verified', 'pay_Tg5Hy7Ju9Ki1Lo:verified', '4.8.9:unable to verify', 'pay_Zz9Zz9Zz9Zz9Zz:unable to verify']);
  const longer = [shown({ version: '4.8.80', id: 'pay_Tg5Hy7Ju9Ki1Lo99' })];
  assert.deepEqual(outcome('Plugin 4.8.8, payment pay_Tg5Hy7Ju9Ki1Lo.', longer), ['4.8.8:unable to verify', 'pay_Tg5Hy7Ju9Ki1Lo:unable to verify']);
});

test('45B: issues, elapsed hours, retries and rechecks cite their evidence', () => {
  const reports = [{ ...shown({ items: [{ number: 827 }] }), tool: 'search_plugin_issues' },
    { ...shown({ window: { from: '2026-11-09 18:00:00', to: '2026-11-10 00:00:00' },
      items: [{ event: 'order.paid', status: 'failed', attempts: 3 }] }), tool: 'webhook_deliveries' }];
  const figs = unsupportedFigures({ proposal: { summary: 'Issue #827 and known #670 bug; issue #826 is unknown. In the last 6 hours order.paid failed after 3 attempts; in the last 48 hours, nothing.' }, results: reports }).figures;
  assert.deepEqual(figs.map(f => `${f.text}:${f.outcome}:${f.evidence.join('|')}`), ['#827:verified:results[0] search_plugin_issues',
    '#670:verified:judge-guidelines.md', '#826:unable to verify:', '6 hours:verified:results[1] webhook_deliveries',
    '3:verified:results[1] webhook_deliveries items[0]', '48 hours:unable to verify:']);
  assert.equal(figs.at(-1).reason, 'no report read covers 48 hours (read: 6)');
  assert.deepEqual(outcome("I'll look again at 00:00 IST on 2 Dec; look again at 01:00 IST.", [], { recheck_at: 1796149800 }),
    ['00:00:verified', '2 Dec:verified', '01:00:contradicted']);
});

test('45B: coverage per metric shows a checker that answers unable to verify to everything', async () => {
  const { outcomeCounts } = await import('../e1/figures.mjs');
  const report = revenueReport({ count: 70, inr: 800 }, { count: 100, inr: 1000 });
  const counts = outcomeCounts(unsupportedFigures({ proposal: { summary: 'Paid revenue fell 20%. Paid orders fell 40%. Sessions were 2,104.' }, results: [report] }).figures);
  assert.deepEqual([counts.verified, counts.contradicted, counts['unable to verify'], counts.decided, counts.figures], [1, 1, 1, 2, 3]);
  assert.deepEqual(counts.byMetric['unrecognised number'], { verified: 0, contradicted: 0, 'unable to verify': 1 });
  const lazy = outcomeCounts([{ metric: 'x', outcome: 'unable to verify' }, { metric: 'y', outcome: 'unable to verify' }]);
  assert.equal(lazy.decided, 0);
});

test('45B: the controls in three outcomes beside the 45A baseline', () => {
  const lines = [];
  const r = main(['controls'], { log: line => lines.push(line) });
  assert.match(lines[0], /catch 30\/30 .*false alarms 2\/34/);
  assert.deepEqual(r.plants, { contradicted: 11, 'unable to verify': 19 });
  assert.equal(r.contradictedRuns, 0);
  assert.equal(r.outcomes.verified + r.outcomes.contradicted + r.outcomes['unable to verify'], r.outcomes.figures);
  assert.match(lines.join('\n'), /45B plants: verified 0\/30, contradicted 11\/30, unable to verify 19\/30/);
  assert.ok(r.items.every(it => it.outcomes.every(f => f.phrase.includes(f.text) && f.reason)));
});
