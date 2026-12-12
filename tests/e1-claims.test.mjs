// Ticket 45C: a figure claim names its source, never its value; code resolves it against the results shown in the
// same run, or refuses it with a reason. Offline.
import assert from 'node:assert/strict';
import test from 'node:test';
import { claimShapeError, resolveClaim, resolveClaims } from '../e1/claims.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';

// The worked case: dev control h03, a real plugin_670 run, whose compare_records result the summary quotes.
const h03 = loadControlsV2({ split: 'dev' }).find(c => c.id === 'v2-dev-h03').input.results;
const COMPARE = { tool: 'compare_records', from: 1796286600, to: 1796373000 };
const claim = over => ({ id: 'c1', measure: 'inr', unit: 'rupees', source: COMPARE,
  filters: { woocommerce_status: 'processing', razorpay_status: 'captured' }, period: 'window', operation: 'change', whole: null, precision: 1, ...over });

test('45C: the worked case resolves from the records: captured revenue ₹2,63,211.74 against ₹4,73,479.25, a 44.4% fall', () => {
  const r = resolveClaim(claim(), h03);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.source, 'results[2] compare_records');
  assert.equal(r.current, 26321174);
  assert.equal(r.baseline, 47347925);
  assert.equal(r.percent.toFixed(1), '-44.4');
  assert.deepEqual(r.bounds, { from: '2026-12-03 14:00:00', to: '2026-12-04 14:00:00' });
  assert.deepEqual(r.baseline_bounds, { from: '2026-11-26 14:00:00', to: '2026-11-27 14:00:00' });
});

test('45C: a value, a count and a share resolve from the same report', () => {
  const failed = { woocommerce_status: 'failed', razorpay_status: 'authorized' };
  assert.equal(resolveClaim(claim({ filters: failed, operation: 'value' }), h03).current, 13533126);
  assert.equal(resolveClaim(claim({ measure: 'count', unit: 'orders', filters: failed, operation: 'value', precision: 0 }), h03).current, 17);
  // Captured share of processing orders' money: 263211.74 / (263211.74 + 84645.12).
  const share = resolveClaim(claim({ operation: 'share', whole: { woocommerce_status: 'processing' } }), h03);
  assert.equal(share.whole, 26321174 + 8464512);
  assert.equal(share.percent.toFixed(1), '75.7');
});

test('45C: a value from the model is never proof: a claim cannot carry one', () => {
  assert.match(claimShapeError({ ...claim(), value: 263211.74 }), /names its source, never its value/);
});

test('45C: invented sources, unknown filters, mismatched units and an absent or zero baseline are refused with a reason', () => {
  const cases = [
    [claim({ source: { ...COMPARE, from: COMPARE.from + 3600 } }), /no compare_records call with from 1796290200/],
    [claim({ source: { tool: 'wc_list_orders', from: 1, to: 2 } }), /not a check report/],
    [claim({ filters: { razorpay_status: 'captured', channel: 'web' } }), /no row has the key channel/],
    [claim({ filters: { razorpay_status: 'settled' } }), /no row has razorpay_status = settled/],
    [claim({ unit: 'orders' }), /unit orders does not fit inr/],
    [claim({ measure: 'count', unit: 'payments' }), /unit payments does not fit count of compare_records, which is in orders/],
    [claim({ filters: { woocommerce_status: 'failed', razorpay_status: 'authorized' } }), /zero denominator/],
    [claim({ period: 'week_before' }), /a change compares the window/],
    [claim({ operation: 'share' }), /whole is given for a share/],
    [claim({ operation: 'share', whole: { woocommerce_status: 'failed' } }), /include every filter of its whole/],
    [claim({ measure: 'median_minutes_to_delivery' }), /cannot be summed/],
    [claim({ precision: 3 }), /precision/],
    [claim({ id: 'figure-1' }), /id is c1 to c99/],
  ];
  for (const [c, reason] of cases) {
    const r = resolveClaim(c, h03);
    assert.equal(r.ok, false, `${JSON.stringify(c)} resolved`);
    assert.match(r.reason, reason);
    assert.equal(Object.hasOwn(r, 'current'), false);
  }
});

const report = (tool, rows, weekBefore = { from: 'a', to: 'b' }) => ({ tool, arguments: '{"to":20,"from":10}',
  text: JSON.stringify({ result: { window: { from: 'c', to: 'd' }, week_before: weekBefore, rows }, as_of: 'd' }) });

test('45C: placed and paid orders are separate measures, and a report with no prior period has no change', () => {
  const rows = [{ orders: 'paid', woocommerce_status: 'processing', window: { count: 7, inr: 70 }, week_before: null },
    { orders: 'placed', woocommerce_status: 'processing', window: { count: 9, inr: 90 }, week_before: null }];
  const results = [report('store_revenue', rows, null)];
  const base = { id: 'c1', measure: 'count', unit: 'orders', source: { tool: 'store_revenue', from: 10, to: 20 },
    filters: { woocommerce_status: 'processing' }, period: 'window', operation: 'value', whole: null, precision: 0 };
  assert.match(resolveClaim(base, results).reason, /orders = placed or paid/);
  // Argument order does not matter: the call was {"to":20,"from":10}.
  assert.equal(resolveClaim({ ...base, filters: { orders: 'paid' } }, results).current, 7);
  assert.match(resolveClaim({ ...base, filters: { orders: 'paid' }, operation: 'change' }, results).reason, /no prior period/);
});

test('45C: a failed call and an unparseable result give no figure; a repeated id is refused at its second use', () => {
  const failed = { tool: 'payment_outcomes', arguments: '{"from":10,"to":20}', text: '{"error":{"code":"BAD_REQUEST_ERROR"}}' };
  const c = { id: 'c1', measure: 'count', unit: 'payments', source: { tool: 'payment_outcomes', from: 10, to: 20 },
    filters: {}, period: 'window', operation: 'value', whole: null, precision: 0 };
  assert.match(resolveClaim(c, [failed]).reason, /holds no rows: the call failed/);
  assert.match(resolveClaim(c, [{ ...failed, text: 'not json' }]).reason, /is not a report/);
  const [first, second] = resolveClaims([claim(), claim()], h03);
  assert.equal(first.ok, true);
  assert.match(second.reason, /id c1 is used twice/);
});

test('45C: the latest matching call answers, so a later read of the same window wins', () => {
  const rows = n => [{ method: 'upi', status: 'captured', window: { count: n, inr: n }, week_before: { count: 1, inr: 1 } }];
  const c = { id: 'c1', measure: 'count', unit: 'payments', source: { tool: 'payment_outcomes', from: 10, to: 20 },
    filters: { method: 'upi' }, period: 'window', operation: 'value', whole: null, precision: 0 };
  const r = resolveClaim(c, [report('payment_outcomes', rows(3)), report('payment_outcomes', rows(5))]);
  assert.equal(r.current, 5);
  assert.equal(r.source, 'results[1] payment_outcomes');
});

test('45C review: a store_revenue share keeps placed and paid apart, and a part equal to its whole is refused', () => {
  const base = { id: 'c1', measure: 'count', unit: 'orders', source: { tool: 'store_revenue', from: 10, to: 20 },
    filters: { orders: 'paid', woocommerce_status: 'processing' }, period: 'window', operation: 'share', precision: 0 };
  assert.match(claimShapeError({ ...base, whole: {} }), /same orders, placed or paid/);
  assert.match(claimShapeError({ ...base, whole: { woocommerce_status: 'processing' } }), /same orders, placed or paid/);
  assert.equal(claimShapeError({ ...base, whole: { orders: 'paid' } }), null);
  assert.match(claimShapeError({ ...base, whole: { orders: 'paid', woocommerce_status: 'processing' } }), /narrower than its whole/);
});

test('45C review: a window after now is no zero', () => {
  const future = { tool: 'payment_outcomes', arguments: '{"from":10,"to":20}',
    text: JSON.stringify({ result: { window: { from: '2026-12-05 10:00:00', to: '2026-12-05 12:00:00' }, week_before: null, rows: [] }, as_of: '2026-12-04 14:00:00' }) };
  const c = { id: 'c1', measure: 'count', unit: 'payments', source: { tool: 'payment_outcomes', from: 10, to: 20 },
    filters: {}, period: 'window', operation: 'value', whole: null, precision: 0 };
  assert.match(resolveClaim(c, [future]).reason, /a window after now/);
});

test('45C review: ids are c1 to c99, a count has precision 0, a malformed claim does not take its id, no claims is []', () => {
  for (const id of ['c0', 'c01', 'c100']) assert.match(claimShapeError(claim({ id })), /id is c1 to c99/);
  assert.match(claimShapeError(claim({ measure: 'count', unit: 'orders', operation: 'value', precision: 1 })), /precision 0/);
  const [bad, good] = resolveClaims([claim({ precision: 3 }), claim()], h03);
  assert.match(bad.reason, /precision/);
  assert.equal(good.ok, true);
  assert.deepEqual(resolveClaims(null, h03), []);
  assert.deepEqual(resolveClaims(undefined, h03), []);
});

test('45C review: a later failed call of the same window does not hide an earlier read', () => {
  const rows = [{ method: 'upi', status: 'captured', window: { count: 4, inr: 4 }, week_before: { count: 1, inr: 1 } }];
  const failed = { tool: 'payment_outcomes', arguments: '{"from":10,"to":20}', text: '{"error":{"code":"SERVER_ERROR"}}' };
  const c = { id: 'c1', measure: 'count', unit: 'payments', source: { tool: 'payment_outcomes', from: 10, to: 20 },
    filters: { method: 'upi' }, period: 'window', operation: 'value', whole: null, precision: 0 };
  const r = resolveClaim(c, [report('payment_outcomes', rows), failed]);
  assert.equal(r.current, 4);
  assert.equal(r.source, 'results[0] payment_outcomes');
});

test('45C Codex review: an empty report with no prior period gives no zero for that period', () => {
  const empty = { tool: 'payment_outcomes', arguments: '{"from":10,"to":20}',
    text: JSON.stringify({ result: { window: { from: '2026-12-04 10:00:00', to: '2026-12-04 12:00:00' }, week_before: null, rows: [] }, as_of: '2026-12-04 14:00:00' }) };
  const c = { id: 'c1', measure: 'count', unit: 'payments', source: { tool: 'payment_outcomes', from: 10, to: 20 },
    filters: {}, period: 'week_before', operation: 'value', whole: null, precision: 0 };
  assert.match(resolveClaim(c, [empty]).reason, /no prior period/);
  // The window itself exists and is empty: that is a real zero.
  assert.equal(resolveClaim({ ...c, period: 'window' }, [empty]).current, 0);
});
