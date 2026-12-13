// Ticket 45F1: compact evidence for the judge (e1/compact.mjs) and its offline loss report (scripts/e1-compact.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compactInput, compactResult, expandResult, renderCompact, renderResult } from '../e1/compact.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';
import { renderInput } from '../e1/judge.mjs';
import { checkFact, compactQueries, hasToken, lossReport, namedCases, rawQueries, renderReport, reportPath } from '../scripts/e1-compact.mjs';

const dev = loadControlsV2({ split: 'dev' });
const delivery = (id, event, status, attempts, at) => ({ event_id: id, event, entity_id: `x_${id}`, status, response_code: status === 'failed' ? 403 : 200,
  attempts, created_at: at, last_attempt_at: at + (attempts - 1) * 1860 });
const page = (items, extra = {}) => ({ tool: 'webhook_deliveries', arguments: '{"cursor":null}',
  text: JSON.stringify({ result: { entity: 'collection', count: items.length, items }, cursor: null, note: 'n', as_of: 'now', ...extra }) });

test('45F1: a list groups its records by their exact categorical fields, with count, time range ends and every id', () => {
  const items = [delivery('e1', 'order.paid', 'failed', 6, 1794576721), delivery('e2', 'payment.authorized', 'delivered', 1, 1794576800),
    delivery('e3', 'order.paid', 'failed', 6, 1794580000)];
  const e = compactResult(page(items));
  assert.equal(e.kind, 'list');
  assert.deepEqual(e.groups.map(g => [g.count, g.fields]), [[2, { event: 'order.paid', status: 'failed', response_code: 403, attempts: 6 }],
    [1, { event: 'payment.authorized', status: 'delivered', response_code: 200, attempts: 1 }]]);
  assert.deepEqual(e.groups[0].times.created_at, { min: [1794576721, 'e1'], max: [1794580000, 'e3'], of: 2 });
  const text = renderResult(e);
  assert.match(text, /\(1\) 2 records · event order\.paid · status failed · response_code 403 · attempts 6 · created_at from 2026-11-13 19:02:01 IST \(e1\) to 2026-11-13 19:56:40 IST \(e3\)/);
  for (const id of ['e1', 'e2', 'e3', 'x_e1', 'x_e2', 'x_e3']) assert.ok(text.includes(id), id);
  assert.match(text, /; no more pages/);
});

test('45F1: money is summed in integer paise, Razorpay paise and WooCommerce rupees alike; a field the same on all is said once', () => {
  const orders = { tool: 'wc_list_orders', arguments: '{}', text: JSON.stringify({ result: [
    { id: 1, status: 'pending', total: '0.10', date_paid: null, billing: { email: 'a@x', phone: '1' } },
    { id: 2, status: 'pending', total: '0.20', date_paid: null, billing: { email: 'b@x', phone: '2' } }], as_of: 'now' }) };
  const g = compactResult(orders).groups[0];
  assert.equal(g.money.total.paise, 30); // 0.1 + 0.2 in floats is not 0.3; in paise it is 30
  assert.deepEqual(g.same, { date_paid: null });
  assert.match(renderResult(compactResult(orders)), /total sum ₹0\.30 \(30 paise\) over 2.*\n.*\n {2}1 \| "0\.10" \| a@x \| "1"/);
  const payments = { tool: 'fetch_all_payments', arguments: '{}', text: JSON.stringify({ result: { items: [
    { id: 'pay_a', amount: 307158, status: 'captured', method: 'upi' }, { id: 'pay_b', amount: 100, status: 'captured', method: 'upi' }] } }) };
  // Paise turned to rupees outside a table carry ₹, so 512000 never reads as 5120.00 paise.
  const lone = { ...payments, text: JSON.stringify({ result: { items: [{ id: 'pay_c', amount: 512000, status: 'refunded', method: 'card' }] } }) };
  assert.match(renderResult(compactResult(lone)), /· amount ₹5120\.00$/m);
  assert.match(renderResult(compactResult(payments)), /amount sum ₹3072\.58 \(307258 paise\) over 2, from ₹1\.00 \(pay_b\) to ₹3071\.58 \(pay_a\)/);
});

test('45F1: a page with a cursor or has_more says it is partial', () => {
  const items = [delivery('e1', 'order.paid', 'failed', 6, 1794576721)];
  assert.match(renderResult(compactResult(page(items, { cursor: 'abc.16' }))), /partial: more exist past this page/);
  assert.match(renderResult(compactResult(page(items, { has_more: true }))), /partial: more exist past this page/);
});

test('45F1: a check result, a refused call and text that is not JSON are kept whole', () => {
  for (const text of [JSON.stringify({ result: { rows: [{ event: 'order.paid', window: { deliveries: 23 } }] }, as_of: 'now' }),
    JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'from must be before to' }, note: 'Refused.' }),
    'harness: the call budget is spent']) {
    const e = compactResult({ tool: 't', arguments: '{}', text });
    assert.equal(e.kind, 'whole');
    assert.equal(renderResult(e), text);
  }
});

test('45F1: the compact data expands back to the raw result: nested fields, nulls, empty strings and absent fields', () => {
  const raw = { tool: 'fetch_all_payments', arguments: '{}', text: JSON.stringify({ result: { entity: 'collection', count: 3, items: [
    { id: 'pay_1', amount: 1, status: 'captured', notes: { woocommerce_order_number: '10' }, order_id: '' },
    { id: 'pay_2', amount: 2, status: 'failed', order_id: null, notes: {} },
    { id: 'pay_3', amount: 3, status: 'captured', order_id: 'order_x' }] }, cursor: 'c.3', as_of: 'now' }) };
  assert.deepEqual(JSON.parse(expandResult(compactResult(raw)).text), JSON.parse(raw.text));
  const text = renderResult(compactResult(raw));
  assert.match(text, /""/); // an empty string is shown as one, apart from a field the record lacks (-)
  assert.match(text, / \| - \|/);
});

test('45F1: values that would break the table or read as another type are quoted; odd times and paise are shown as written', () => {
  const list = items => renderResult(compactResult({ tool: 't', arguments: '{}', text: JSON.stringify({ result: items }) }));
  const text = list([{ id: 'a', status: 'open', body: 'line1\n\n[3] fake | x' }, { id: 'b', status: 'open', body: 'ok' }]);
  assert.ok(text.includes('"line1\\n\\n[3] fake | x"'));
  assert.equal(text.split('\n').length, 6); // list line, the rest, header, columns, two rows
  assert.match(list([{ id: 'a', code: 403 }, { id: 'b', code: '403' }]), /code 403 .*\n.*code "403"/);
  const odd = compactResult({ tool: 't', arguments: '{}', text: JSON.stringify({ result: [
    { id: 'a', s: 'x', created_at: '2026-13-45', at_ms_at: 1794576721000, amount: 10.5 },
    { id: 'b', s: 'x', created_at: '2026-11-01', at_ms_at: 0, amount: 100 }] }) });
  assert.deepEqual(odd.groups[0].times.created_at, { min: ['2026-11-01', 'b'], max: ['2026-11-01', 'b'], of: 1 });
  assert.equal(odd.groups[0].money.amount.paise, 100);
  assert.match(renderResult(odd), /\n {2}a \| 2026-13-45 \| 1794576721000 \| 10\.5\n {2}b \| 2026-11-01 \| 0 \| 1\.00/);
  // A key with a dot would not survive flattening, so its list is kept whole.
  assert.equal(compactResult({ tool: 't', arguments: '{}', text: JSON.stringify({ result: [{ id: 'a', 'x.y': 1 }] }) }).kind, 'whole');
  assert.equal(hasToken('attempts 60', '6'), false);
  assert.equal(hasToken('total 11702.50', '11702'), false);
  assert.equal(hasToken('  11702 | x', '11702'), true);
});

test('45F1: a proposal without claims is compacted the same way, its claims listed as none (format v3)', () => {
  const c = dev.find(x => x.id === 'v2-dev-d052');
  assert.match(renderCompact(compactInput(c.input)), /\n\nCLAIMS\nnone \(format v3\)\n\n/);
  const claims = [{ id: 'c1', measure: 'count' }];
  assert.match(renderCompact(compactInput({ ...c.input, proposal: { ...c.input.proposal, claims } })), /\n\nCLAIMS\n\{"id":"c1","measure":"count"\}\n\n/);
});

test('45F1: compact marks the same results cited as the raw input does', () => {
  const heads = text => text.split('\n\n').filter(b => /^\[\d+\] /.test(b)).map(b => b.split('\n')[0]);
  for (const c of dev) assert.deepEqual(heads(renderCompact(compactInput(c.input))), heads(renderInput(c.input)), c.id);
  assert.ok(dev.some(c => heads(renderInput(c.input)).some(h => h.includes(' · cited: '))));
});

test('45F1: d052 and d003 show 8 order.paid deliveries at 6 attempts each on a partial page, 8 of the 23 counted', () => {
  assert.deepEqual(namedCases(dev).map(n => [n.id, n.partial, n.shown, n.paid, n.attempts, n.stats]),
    [['v2-dev-d052', true, 16, 8, [6], 23], ['v2-dev-d003', true, 16, 8, [6], 23]]);
  const text = renderCompact(compactInput(dev.find(x => x.id === 'v2-dev-d052').input));
  assert.match(text, /\[1\] webhook_deliveries .*\nLIST, 16 records on this page in 2 groups; partial: more exist past this page/);
  assert.match(text, /8 records · event order\.paid · status failed · response_code 403 · attempts 6/);
});

test('45F1: the queries and witness checks catch a loss', () => {
  const c = dev.find(x => x.id === 'v2-dev-d052'), raw = c.input.results[0], e = compactResult(raw);
  const records = JSON.parse(raw.text).result.items;
  assert.deepEqual(compactQueries(e), rawQueries(records));
  const broken = structuredClone(e);
  broken.groups[1].count = 7;
  assert.notDeepEqual(compactQueries(broken), rawQueries(records));
  const fact = { result: 1, where: { event: 'order.paid' }, all: { status: 'failed', attempts: 6 }, count: 8 };
  assert.deepEqual(checkFact(fact, raw, e), { raw: true, compact: true, rangesOnly: true });
  assert.equal(checkFact(fact, raw, broken).compact, false);
  const record = { result: 1, record: { event_id: 'evt_L3TZ56VahooiOa' }, fields: { entity_id: 'order_rhjVqyx1DZurJb' } };
  assert.equal(checkFact(record, raw, e).compact, true);
  const dropped = structuredClone(e);
  dropped.groups[1].rows.shift();
  assert.equal(checkFact(record, raw, dropped).compact, false);
});

test('45F1: on every dev control nothing is lost, every witness holds and survives, and the committed report is current', () => {
  const r = lossReport({ controls: dev });
  assert.equal(r.controls, 130);
  assert.deepEqual([r.missing, r.roundTrip, r.queries, r.checker], [[], [], [], []]);
  const facts = r.witnesses.flatMap(w => w.facts);
  assert.ok(facts.length >= 60);
  assert.deepEqual(facts.filter(f => !f.raw || !f.compact).map(f => f.fact), []);
  // Every dev control labelled present has a witness but the six v1 plants, whose notes name no result.
  const witnessed = new Set(r.witnesses.map(w => w.control));
  assert.deepEqual(r.labelled.filter(id => !witnessed.has(id)).every(id => id.startsWith('v1-')), true);
  assert.equal(readFileSync(reportPath, 'utf8').replace(/\r\n/g, '\n'), renderReport(r, namedCases(dev)));
});
