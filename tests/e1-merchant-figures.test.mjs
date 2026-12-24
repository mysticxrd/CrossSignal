// Evidence explorer, ticket 03: the periods, rows and sum behind a figure. Fictional and offline.
import assert from 'node:assert/strict';
import test from 'node:test';
import { claimHtml } from '../e1/merchant-evidence-html.mjs';
import { merchantEvidence } from '../e1/merchant-evidence.mjs';
import { workingOf } from '../e1/merchant-figures.mjs';
import { CHECK_TOOLS } from '../e1/tools/checks.mjs';
import { resolveProposalClaims } from '../e1/toolset-v4.mjs';
import { claim, investigation, REPORT } from './fixtures/e1-evidence.mjs';

const on = (key, value) => ({ key, value }), captured = [on('status', 'captured')];
const row = (method, status, now, before) => ({ method, status, window: { count: now, inr: now * 99.99 }, week_before: before === null ? null : { count: before, inr: before * 99.99 } });
const ROWS = [row('upi', 'captured', 40, 70), row('card', 'captured', 20, 30), row('upi', 'failed', 30, 0)];
const report = (rows = ROWS, over = {}) => ({ ...REPORT, result: { ...REPORT.result, rows, ...over } });
const NEW_STORE = report([row('upi', 'captured', 40, null), row('upi', 'failed', 30, null)], { week_before: null });

function figure(t, { calls = [report()], ...over } = {}) {
  const evidence = merchantEvidence(investigation(t, { calls, cite: [], claims: [claim('c1', 'captured', over)], summary: 'So {c1}.' }));
  assert.equal(evidence.status, 'ready');
  const found = evidence.claims.find(c => c.id === 'c1');
  return { ...found, html: claimHtml(evidence, 'c1') };
}
const SHARE = { operation: 'share', filters: [on('status', 'captured'), on('method', 'upi')], whole: captured };

test('a change shows both periods, the rows it counted, its unit and its sum', t => {
  const { working: w, html } = figure(t);
  assert.deepEqual(w.periods, [{ name: 'window', from: '2026-12-03 14:00:00', to: '2026-12-04 14:00:00' },
    { name: 'week_before', from: '2026-11-26 14:00:00', to: '2026-11-27 14:00:00' }]);
  assert.deepEqual(w.rows.map(r => r.values), [['40', '70'], ['20', '30']]);
  assert.deepEqual([w.totals, w.left_out, w.cut_off, w.as_of], [['60', '100'], 1, false, '2026-12-04 14:00:00']);
  assert.match(html, /<dt>Period<\/dt><dd>2026-12-03 14:00:00 to 2026-12-04 14:00:00 IST<\/dd>/);
  assert.match(html, /<dt>Compared with<\/dt><dd>2026-11-26 14:00:00 to 2026-11-27 14:00:00 IST, the same hours a week earlier<\/dd>/);
  assert.match(html, /<dt>Unit<\/dt><dd>Payments<\/dd><dt>Rows counted<\/dt><dd>status captured<\/dd>/);
  assert.match(html, /<th scope="row">method upi, status captured<\/th><td>40<\/td><td>70<\/td>/);
  assert.match(html, /<th scope="row">Total counted<\/th><td>60<\/td><td>100<\/td>/);
  assert.match(html, /Other rows in this report, not used: 1<[\s\S]*Calculation: \(60 − 100\) ÷ 100: fell 40%</);
  assert.doesNotMatch(html, /Incomplete period|No record/);
});

test('money is added in paise, and a share and a single period show their own sums', t => {
  const change = figure(t, { measure: 'inr', unit: 'rupees', precision: 1 });
  assert.deepEqual(change.working.totals, ['₹5,999.40', '₹9,999.00']);
  assert.match(change.html, /<dd>Rupees<\/dd>[\s\S]*Calculation: \(₹5,999\.40 − ₹9,999\.00\) ÷ ₹9,999\.00: fell 40\.0%/);
  const share = figure(t, SHARE);
  assert.deepEqual([share.working.totals, share.working.whole_totals, share.working.rows.map(r => r.counted)], [['40'], ['60'], [true, false]]);
  assert.match(share.html, /<dt>Share of<\/dt><dd>status captured<\/dd>[\s\S]*Total of all rows shown<\/th><td>60<[\s\S]*Calculation: 40 ÷ 60: 67%/);
  const total = figure(t, { operation: 'value', filters: [], period: 'week_before' });
  assert.deepEqual([total.working.periods.map(p => p.name), total.working.totals], [['week_before'], ['100']]);
  assert.match(total.html, /Period \(the week before\)[\s\S]*Nothing: this figure covers one period<[\s\S]*every row[\s\S]*add up to 100</);
  for (const { text, html } of [change, share]) assert.ok(text.includes(/Calculation: .*: (.*)<\/p>/.exec(html)[1]));
});

test('a large amount is not taken for a phone number, and the working writes numbers as the figure does', t => {
  const big = (now, before) => ({ calls: [report([{ method: 'upi', status: 'captured', window: { count: now, inr: 98765432.1 }, week_before: { count: before, inr: 5999.6 } }])] });
  const money = { measure: 'inr', unit: 'rupees', operation: 'value' };
  assert.match(figure(t, { ...big(1, 1), ...money, precision: 2 }).html, /The counted rows add up to ₹9,87,65,432\.10</);
  const rounded = figure(t, { ...big(1, 1), ...money, period: 'week_before' });
  assert.match(rounded.text, /came to ₹6,000 /);
  assert.match(rounded.html, /The counted rows add up to ₹5,999\.60, written as ₹6,000</);
  const counts = figure(t, big(123456, 100000));
  assert.match(counts.text, /to 1,23,456 from 1,00,000 /);
  assert.match(counts.html, /<td>1,23,456<\/td><td>1,00,000<\/td>[\s\S]*\(1,23,456 − 1,00,000\) ÷ 1,00,000: rose 23%/);
});

test('changing a counted row moves the sum, and changing any other row does not', t => {
  for (const over of [{}, SHARE, { operation: 'value' }, { measure: 'inr', unit: 'rupees' }]) {
    const before = figure(t, over), counted = r => r.status === 'captured' && (!over.whole || r.method === 'upi');
    for (const [i, changed] of ROWS.entries()) {
      const after = figure(t, { ...over, calls: [report(ROWS.with(i, row(changed.method, changed.status, 11, 13)))] });
      const moved = changed.status === 'captured';
      (moved ? assert.notDeepEqual : assert.deepEqual)([after.text, after.working], [before.text, before.working]);
      (counted(changed) ? assert.notDeepEqual : assert.deepEqual)(after.working.totals, before.working.totals);
    }
  }
});

test('missing history says so and is never a zero, while a week that held none is', t => {
  const change = figure(t, { calls: [NEW_STORE] });
  assert.deepEqual([change.label, change.why, change.working.totals, change.working.rows[0].values], ['unknown', 'no_history', ['40', null], ['40', null]]);
  assert.match(change.html, /The report has no week before\. That history is missing, not zero/);
  assert.match(change.html, /Nothing: the report has no week before[\s\S]*Total counted<\/th><td>40<\/td><td>No record<\/td>/);
  assert.doesNotMatch(change.html, /<td>0<\/td>|Calculation:/);
  // A quiet new store: with no rows at all, an empty sum must not become zero either.
  const quiet = figure(t, { calls: [report([], { week_before: null })], filters: [] });
  assert.deepEqual(quiet.working.totals, ['0', null]);
  const past = figure(t, { calls: [NEW_STORE], operation: 'value', period: 'week_before' });
  assert.deepEqual([past.why, past.working.totals], ['no_history', [null]]);
  assert.match(past.html, /<dt>Period \(the week before\)<\/dt><dd>No record<\/dd>/);
  assert.match(figure(t, { calls: [NEW_STORE], operation: 'value' }).html, /Nothing: the report has no week before\. That history is missing/);
  const none = figure(t, { filters: [on('status', 'failed')] });
  assert.deepEqual([none.why, none.working.totals], ['zero_before', ['30', '0']]);
  assert.match(none.html, /came to zero, so there is no percentage change[\s\S]*<td>30<\/td><td>0<\/td>/);
});

test('a window cut off when the report ran says so', t => {
  const to = REPORT.args.to + 6 * 3600, calls = [{ ...report(), args: { ...REPORT.args, to } }], source = { tool: REPORT.tool, from: REPORT.args.from, to };
  const { working, html } = figure(t, { calls, source });
  assert.deepEqual([working.cut_off, working.asked_to, working.periods[0].to], [true, '2026-12-04 20:00:00', '2026-12-04 14:00:00']);
  assert.match(html, /Incomplete period: the report was asked for records up to 2026-12-04 20:00:00 IST but was run before then, so it stops early\. The week before stops at the same hour/);
  assert.doesNotMatch(figure(t, { calls, source, operation: 'value' }).html, /week before stops/);
});

// The reports above are written by hand. These come from the checks themselves, over a store of three orders.
test('the real checks give the shapes this reads: a cut-off window, absent history and every row grouping', async t => {
  const now = REPORT.args.to, WEEK = 7 * 86400, from = now - 86400, id = n => 'order_' + String(n).repeat(14);
  const store = first => {
    const made = [now - 7200, now - 3600, first].map((at, i) => ({ woo_id: i + 1, status: ['processing', 'pending', 'on-hold'][i], total_paise: 10050, created_at: at,
      paid_at: at + 60, pay: { id: 'pay_' + String(i).repeat(14), order_id: id(i), amount_paise: 10050, method: 'upi', status: i === 1 ? 'failed' : 'captured', created_at: at } }));
    const page = (list, skip, count) => ({ ok: true, body: { items: list.slice(skip, skip + count) } }), inside = (at, w) => at >= w.from && at <= w.to;
    const unix = text => Date.parse(text + '+05:30') / 1000;
    return { now: async () => now, fetchAllPayments: async w => page(made.map(o => o.pay).filter(p => inside(p.created_at, w)), w.skip, w.count),
      fetchWebhookDeliveries: async w => page(made.map((o, i) => ({ event: 'payment.authorized', entity_id: o.pay.id, created_at: o.created_at + 30,
        attempts: [{ at: o.created_at + 31, response_code: i ? 500 : 200 }] })).filter(d => inside(d.created_at, w)), w.skip, w.count),
      wcListOrders: async q => ({ ok: true, body: made.filter(o => inside(o.created_at, { from: unix(q.after), to: unix(q.before) }))
        .sort((a, b) => a.created_at - b.created_at).slice(q.offset, q.offset + q.per_page) }),
      wcOrderNotes: async n => ({ ok: true, body: [{ note: `Razorpay OrderId: ${id(n - 1)}` }] }) };
  };
  const source = { from, to: now + 3600 };
  for (const [first, has_history] of [[from - WEEK - 60, true], [from + 60, false]]) for (const tool of CHECK_TOOLS) {
    const { result } = await tool.handler(source, { backend: store(first), now });
    const unit = { compare_records: 'orders', store_revenue: 'orders', webhook_delivery_stats: 'deliveries' }[tool.name] ?? 'payments';
    const { working: w } = figure(t, { calls: [{ tool: tool.name, args: source, result, at: '2026-12-04 14:00:00' }], operation: 'value', unit,
      source: { tool: tool.name, ...source }, measure: unit === 'deliveries' ? unit : 'count', filters: tool.name === 'store_revenue' ? [on('orders', 'placed')] : [] });
    assert.deepEqual([w.cut_off, w.has_history, w.asked_to, w.periods[0].to], [true, has_history, '2026-12-04 15:00:00', '2026-12-04 14:00:00'], tool.name);
    assert.ok(Number(w.totals[0]) > 0 && w.rows.length && w.rows.every(r => r.group.length && r.group.every(g => g.value !== null)), tool.name);
  }
});

test('a figure with no rows behind it gives its reason and never what the investigation typed', t => {
  const gone = { ...REPORT.args, from: REPORT.args.from - 60 };
  for (const [why, over] of Object.entries({ not_read: { source: { tool: REPORT.tool, ...gone } }, no_row: { filters: [on('status', 'Peregrine')] },
    not_started: { calls: [report([], { week_before: null, window: { from: '2026-12-05 14:00:00', to: '2026-12-06 14:00:00' } })] },
    no_answer: { calls: [{ ...REPORT, envelope: { error: { code: 'SERVER_ERROR' }, note: 'n' } }] }, not_usable: { precision: 9 },
    zero_whole: { ...SHARE, calls: [report(ROWS.map(r => row(r.method, r.status, 0, 5)))] } })) {
    const found = figure(t, over);
    assert.deepEqual([found.label, found.why, found.text], ['unknown', why, null]);
    assert.equal(found.working === null, why !== 'zero_whole', why);
    assert.match(found.html, /Code could not work this figure out\. [A-Z]/);
    assert.doesNotMatch(found.html, /Peregrine|undefined|Calculation:/);
  }
  // One id given twice: the malformed claim does not hide what the report says about the other.
  const twice = merchantEvidence(investigation(t, { calls: [NEW_STORE], claims: [claim('c1', 'captured', { unit: 'orders' }), claim('c1')], summary: 'So {c1}.' }));
  assert.deepEqual(twice.claims.filter(c => c.kind === 'figure').map(c => [c.id, c.why, c.working.totals]), [['c1', 'no_history', ['40', null]]]);
  const evidence = merchantEvidence(investigation(t, { claims: [], summary: 'So {c4}.' }));
  assert.match(claimHtml(evidence, 'c4'), /a figure the investigation never defined/);
});

test('rows that do not add up to the figure throw, and a grouping it does not know is named without its value', () => {
  const at = rows => [{ tool: REPORT.tool, arguments: JSON.stringify(REPORT.args), text: JSON.stringify(report(rows)) }];
  const made = claim('c1'), [resolved] = resolveProposalClaims([made], at(ROWS));
  assert.equal(workingOf(made, resolved, at(ROWS)).totals[0], '60');
  assert.throws(() => workingOf(made, resolved, at(ROWS.slice(1))), /Changed figure/);
  const [first] = workingOf(made, resolved, at(ROWS.map(r => ({ ...r, customer: 'Zenobia' })))).rows;
  assert.deepEqual(first.group, [on('method', 'upi'), on('status', 'captured'), on('customer', null)]);
});
