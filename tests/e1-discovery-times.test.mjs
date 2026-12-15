import assert from 'node:assert/strict';
import test from 'node:test';
import { callTimes } from '../e1/discovery-times.mjs';

const start = 1735689600;
const show = (tool, args, result, as_of) => callTimes({ tool, arguments: JSON.stringify(args),
  result: JSON.stringify({ result, as_of }) });

test('Unix seconds keep the recorded value and both dates at IST midnight', () => {
  const html = show('webhook_deliveries', { from: start - 19801, to: start - 19800 },
    { items: [{ created_at: start - 19801, last_attempt_at: start - 19800 }] });
  assert.match(html, /Requested elapsed · 1 s/);
  assert.match(html, /items\[0\]\.created_at<\/th><td>1735669799<\/td><td>2024-12-31 23:59:59<\/td><td>2024-12-31 18:29:59/);
  assert.match(html, /last_attempt_at<\/th><td>1735669800<\/td><td>2025-01-01 00:00:00<\/td><td>2024-12-31 18:30:00/);
  for (const tool of ['list_messages', 'fetch_all_payments', 'fetch_all_refunds', 'fetch_order_payments'])
    assert.match(show(tool, {}, { items: [{ created_at: start }] }), /items\[0\]\.created_at/);
  assert.match(show('wait', { hours: 2 }, { now: start }), /result.now/);
  assert.match(show('propose', { recheck_at: start }), /recheck_at/);
  assert.match(show('fetch_payment', {}, { created_at: start }), /result.created_at/);
});

test('requested and returned spans remain separate, with no extra second for inclusive endpoints', () => {
  const html = show('store_revenue', { from: start, to: start + 21600 }, {
    window: { from: '2025-01-01 05:30:00', to: '2025-01-01 07:31:02' },
    week_before: { from: '2024-12-25 05:30:00', to: '2024-12-25 07:31:02' },
    rows: [{ window: { from: start + 1, to: start + 2 } }],
  });
  assert.match(html, /Requested elapsed · 6 h.*Result window elapsed · 2 h 1 min 2 s.*Week before elapsed · 2 h 1 min 2 s/);
  assert.doesNotMatch(html, /1735689601/);
  assert.match(show('list_messages', { from: start, to: start }), /elapsed · 0 s/);
  assert.match(show('list_messages', { from: start, to: start - 1 }), /elapsed · unavailable/);
});

test('store-local and UTC sources use their own declared zones across leap day', () => {
  const a = '2024-03-01T00:00:00', b = '2024-02-29T18:30:00';
  const html = show('wc_list_orders', { after: a, before: '2024-03-02T00:01:00' }, [{ date_created: a }]);
  assert.match(html, /1 d 1 min/);
  const pair = /<td>2024-03-01 00:00:00<\/td><td>2024-02-29 18:30:00<\/td>/g;
  assert.equal(show('wc_get_order', {}, { order: { date_paid: a, date_paid_gmt: b } }).match(pair).length, 2);
  assert.equal(show('list_deploys', {}, [{ created_at: b + 'Z' }]).match(pair).length, 1);
  assert.equal(show('search_plugin_issues', {}, { items: [{ updated_at: b + 'Z' }] }).match(pair).length, 1);
  assert.equal(show('list_deploys', {}, [{ created_at: b }]), '');
  assert.equal(show('wc_get_order', {}, { order: { date_paid: '2025-02-29T00:00:00' } }), '');
});

test('calendar ranges count IST dates, using the recorded day only for relative dates', () => {
  const args = { dateRanges: [{ startDate: '2024-02-28', endDate: '2024-03-01' },
    { startDate: '2024-02-29', endDate: 'today' }] };
  assert.match(show('ga4_run_report', args, {}, '2024-03-01 00:01:00'), /3 IST calendar days.*2 IST calendar days/);
  assert.match(show('ga4_run_report', args), /3 IST calendar days.*duration unavailable/);
});

test('no unit inference, field-name search or ambiguous parsing', () => {
  const ids = { id: start, order_id: start, amount: start, nested: { created_at: start } };
  assert.equal(show('fetch_payment', ids, ids), '');
  assert.equal(show('unknown', { from: start, to: start }, { created_at: start }), '');
  for (const v of [null, false, '1735689600', start * 1000, start + 0.5, -1, '<img>'])
    assert.equal(show('fetch_payment', {}, { created_at: v }), '');
  for (const raw of ['{bad', '{"from":1,"from":1735689600}', '{"from":1735689600.00000001}'])
    assert.equal(callTimes({ tool: 'fetch_all_payments', arguments: raw }), '');
});
