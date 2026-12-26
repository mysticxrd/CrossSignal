// Writes the merchant demo's fictional incident, merchant-demo/incidents/paid-but-pending.json. Its store, figures and
// words are made up by hand: no model ran and no recorded run is read. Only the evidence is code's: the made-up calls
// go through a run log and e1/merchant-evidence.mjs, the path a real recording will take.
// Usage: node scripts/merchant-demo-example.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { merchantEvidence } from '../e1/merchant-evidence.mjs';
import { ist } from '../e1/tools/core.mjs';
import { FORMAT, readIncident } from '../merchant-demo/incident.mjs';
import { investigation } from '../tests/fixtures/e1-evidence.mjs';

const DAY = 86400, WEEK = 7 * DAY, NOW = 1796373000; // 2026-12-04 14:00 IST
export const EXAMPLE = fileURLToPath(new URL('../merchant-demo/incidents/paid-but-pending.json', import.meta.url));

// Six orders paid in Razorpay and still pending in WooCommerce: ₹12,000 together.
const ORDERS = [1500, 2500, 1200, 2800, 1000, 3000].map((inr, i) => ({ id: 1041 + i, inr, at: NOW - (20 - 3 * i) * 3600,
  payment: `pay_Example000000${i + 1}`, razorpay: `order_Example000000${i + 1}` }));
const window = { from: NOW - DAY, to: NOW };
const row = (keys, now, before) => ({ ...keys, window: { count: now[0], inr: now[1] }, week_before: { count: before[0], inr: before[1] } });
const report = (tool, rows) => ({ tool, args: window, at: ist(NOW), result: { window: { from: ist(NOW - DAY), to: ist(NOW) },
  week_before: { from: ist(NOW - DAY - WEEK), to: ist(NOW - WEEK) }, rows } });
const deliveries = (all, failed) => ({ deliveries: all, delivered_first_try: all - failed, delivered_after_retries: 0, not_delivered: failed,
  median_minutes_to_delivery: 0.1, max_minutes_to_delivery: 0.4 });

const CALLS = [
  report('store_revenue', [row({ orders: 'paid', woocommerce_status: 'processing' }, [34, 68000], [50, 100000]),
    row({ orders: 'placed', woocommerce_status: 'pending' }, [6, 12000], [0, 0]),
    row({ orders: 'placed', woocommerce_status: 'processing' }, [34, 68000], [50, 100000])]),
  { tool: 'ga4_run_report', args: { from: '2026-11-26', to: '2026-12-03' }, at: ist(NOW), result: {
    dimensionHeaders: [{ name: 'date' }], metricHeaders: ['sessions', 'checkouts'].map(name => ({ name })), metadata: { currencyCode: 'INR' },
    rows: [['20261126', 2010, 121], ['20261203', 1990, 119]].map(([day, ...counts]) => (
      { dimensionValues: [{ value: day }], metricValues: counts.map(n => ({ value: String(n) })) })) } },
  report('payment_outcomes', [row({ method: 'upi', status: 'captured' }, [40, 80000], [50, 100000])]),
  report('compare_records', [row({ woocommerce_status: 'pending', razorpay_status: 'captured' }, [6, 12000], [0, 0]),
    row({ woocommerce_status: 'processing', razorpay_status: 'captured' }, [34, 68000], [50, 100000])]),
  report('webhook_delivery_stats', [{ event: 'payment.captured', window: deliveries(40, 6), week_before: deliveries(50, 0) }]),
  { tool: 'fetch_all_payments', args: { ...window, cursor: null }, at: ist(NOW), result: { items: ORDERS.map(o => ({ id: o.payment, entity: 'payment',
    amount: o.inr * 100, currency: 'INR', status: 'captured', order_id: o.razorpay, method: 'upi', amount_refunded: 0, captured: true, created_at: o.at })) } },
  ...ORDERS.map(o => ({ tool: 'wc_get_order', args: { order_id: o.id }, at: ist(NOW), result: {
    order: { id: o.id, status: 'pending', currency: 'INR', total: `${o.inr}.00`, date_created: ist(o.at).replace(' ', 'T'), date_paid: null,
      payment_method: 'razorpay', transaction_id: '' },
    notes: [{ author: 'system', customer_note: false, note: `Razorpay OrderId: ${o.razorpay}` }] } })),
];

const figure = (id, tool, filters, over = {}) => ({ id, source: { tool, ...window }, filters: Object.entries(filters).map(([key, value]) => ({ key, value })),
  measure: 'inr', unit: 'rupees', period: 'window', operation: 'value', whole: null, precision: 0, ...over });
const stuck = { woocommerce_status: 'pending', razorpay_status: 'captured' };
const PROPOSAL = {
  cause: 'webhook_delayed', cause_note: null,
  summary: '{c1}. {c2}. {c3}. {c4}. {c5}.',
  claims: [
    figure('c1', 'store_revenue', { orders: 'paid' }, { operation: 'change' }),
    figure('c2', 'compare_records', stuck, { measure: 'count', unit: 'orders' }),
    figure('c3', 'compare_records', stuck),
    figure('c4', 'webhook_delivery_stats', { event: 'payment.captured' }, { measure: 'not_delivered', unit: 'deliveries' }),
    figure('c5', 'payment_outcomes', { status: 'captured' }, { operation: 'change' })],
  cite: [...ORDERS.flatMap(o => [`order:${o.id}`, o.payment]), 'ga4:2026-11-26', 'ga4:2026-12-03'],
};

const week = (from, paise) => ({ from, revenue_paise: paise });
const followUp = (from, paise) => ({ from, to: from + DAY, revenue_paise: paise, sale_week: false,
  weeks: [week(from - WEEK, 10100000), week(from - 2 * WEEK, 9900000), week(from - 3 * WEEK, 10000000)] });

export function example() {
  const cleanups = [];
  try {
    const evidence = merchantEvidence(investigation({ after: fn => cleanups.push(fn) }, { calls: CALLS, ...PROPOSAL }));
    return {
      format: FORMAT, id: 'paid-but-pending', title: 'Six customers paid, but their orders still say unpaid',
      source: { investigation: { kind: 'fictional' }, consequences: { kind: 'fictional' } },
      alert: { now: NOW, dip_window: window, dip_revenue_paise: 6800000, comparison_window: { from: window.from - WEEK, to: window.to - WEEK },
        comparison_revenue_paise: 10000000, gap_paise: 3200000, gap_pct: 32, threshold_pct: 25 },
      steps: [
        { id: 'traffic', checked: 'Website visits and checkouts', why: 'Fewer visitors would mean fewer sales.',
          learned: 'Visits and checkouts were about the same as a week earlier.', claims: ['record:ga4:2026-12-03', 'record:ga4:2026-11-26'] },
        { id: 'payments', checked: 'Payments taken by Razorpay', why: 'If payments were failing, less money would come in.',
          learned: 'Razorpay took ₹80,000, against ₹1,00,000 a week earlier. That is less, but more than the ₹68,000 the store counted.', claims: ['c5'] },
        { id: 'records', checked: 'Razorpay payments against store orders', why: 'The store and Razorpay should agree on who has paid.',
          learned: 'Six orders worth ₹12,000 are paid in Razorpay and still unpaid in the store.', claims: ['c2', 'c3'] },
        { id: 'messages', checked: 'The messages Razorpay sends the store', why: 'The store marks an order paid when Razorpay tells it to.',
          learned: 'Six payment messages had still not arrived.', claims: ['c4'] },
      ],
      findings: [
        { id: 'stuck-orders', text: 'Six orders were paid in Razorpay but are still unpaid in your store.', claim: 'c2' },
        { id: 'stuck-value', text: 'Together they are worth ₹12,000.', claim: 'c3' },
        { id: 'cause', text: 'The store probably does not know about these payments yet, because the messages from Razorpay are delayed.', claim: 'cause' },
        { id: 'rest-of-gap', text: 'Why the other ₹20,000 is missing. Razorpay took fewer payments than a week earlier, and nothing checked explains it.', claim: null },
      ],
      evidence,
      proposal: { actions: ['mark_orders_paid'], orders: ORDERS.map(o => ({ id: o.id, paise: o.inr * 100 })) },
      branches: {
        // The six orders count on the day they are marked paid. Sales then stay below normal: the fix worked, the drop did not go away.
        approve: { follows: null, applied: ORDERS.map(o => o.id), connection_repaired: false, newly_stuck: { orders: 4, paise: 800000 }, windows: [followUp(NOW, 9400000), followUp(NOW + DAY, 8200000)] },
        reject: { follows: null, applied: [], connection_repaired: false, newly_stuck: null, windows: [] },
      },
    };
  } finally {
    cleanups.forEach(fn => fn());
  }
}

export const exampleText = () => `${JSON.stringify(example(), null, 1)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = exampleText();
  readIncident(JSON.parse(text));
  if (!process.argv.includes('--check')) writeFileSync(EXAMPLE, text);
  else if (readFileSync(EXAMPLE, 'utf8').replace(/\r\n/g, '\n') !== text) throw new Error('The fictional incident has drifted: run node scripts/merchant-demo-example.mjs');
}
