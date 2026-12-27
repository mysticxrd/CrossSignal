// Writes the merchant demo's second fictional incident, merchant-demo/incidents/no-change.json: revenue fell because
// fewer people visited, and nothing in the store needs changing. Made the same way as the first (merchant-demo-example.mjs).
// Usage: node scripts/merchant-demo-no-change.mjs [--check]
import { fileURLToPath } from 'node:url';
import { FORMAT } from '../merchant-demo/incident.mjs';
import { deliveries, evidenceOf, handwritten, incidentText, row, save, visits } from './merchant-demo-example.mjs';

// The alert comes at midnight, so the day it covers is the whole day that visits are counted in.
const DAY = 86400, WEEK = 7 * DAY, NOW = 1796841000; // 2026-12-10 00:00 IST
export const NO_CHANGE = fileURLToPath(new URL('../merchant-demo/incidents/no-change.json', import.meta.url));

const { window, report, figure, followUp } = handwritten(NOW, [45000000, 44000000, 46000000]);
const paid = [[162, 324000], [225, 450000]];
const CALLS = [
  report('store_revenue', [row({ orders: 'paid', woocommerce_status: 'processing' }, ...paid), row({ orders: 'placed', woocommerce_status: 'processing' }, ...paid)]),
  visits(NOW, ['2026-12-02', '2026-12-09'], [['20261202', 4000, 230], ['20261209', 2880, 166]]),
  report('payment_outcomes', [row({ method: 'upi', status: 'captured' }, ...paid), row({ method: 'upi', status: 'failed' }, [8, 16000], [11, 22000])]),
  report('compare_records', [row({ woocommerce_status: 'processing', razorpay_status: 'captured' }, ...paid)]),
  report('webhook_delivery_stats', [{ event: 'payment.captured', window: deliveries(162, 0), week_before: deliveries(225, 0) }]),
];
const failed = over => ['payment_outcomes', { status: 'failed' }, { measure: 'count', unit: 'payments', ...over }];
const PROPOSAL = {
  cause: 'traffic_drop', cause_note: null,
  summary: '{c1}. {c2}. {c3}. {c4}. {c5}. {c6}. {c7}.',
  claims: [
    figure('c1', 'store_revenue', { orders: 'paid' }, { operation: 'change' }),
    figure('c2', 'payment_outcomes', { status: 'captured' }, { operation: 'change' }),
    figure('c3', ...failed()), figure('c4', ...failed({ period: 'week_before' })),
    figure('c5', 'compare_records', { woocommerce_status: 'processing', razorpay_status: 'captured' }, { measure: 'count', unit: 'orders' }),
    figure('c6', 'payment_outcomes', { status: 'captured' }, { measure: 'count', unit: 'payments' }),
    figure('c7', 'webhook_delivery_stats', { event: 'payment.captured' }, { measure: 'not_delivered', unit: 'deliveries' })],
  cite: ['ga4:2026-12-02', 'ga4:2026-12-09'],
};

export const noChange = () => ({
  format: FORMAT, id: 'no-change', title: 'Fewer people visited the store, and nothing in it needs changing',
  source: { investigation: { kind: 'fictional' }, consequences: { kind: 'fictional' } },
  alert: { now: NOW, dip_window: window, dip_revenue_paise: 32400000, comparison_window: { from: window.from - WEEK, to: window.to - WEEK },
    comparison_revenue_paise: 45000000, gap_paise: 12600000, gap_pct: 28, threshold_pct: 25 },
  steps: [
    { id: 'traffic', checked: 'Website visits and checkouts', why: 'Fewer visitors would mean fewer sales.',
      learned: 'Your store had 2,880 visits, against 4,000 a week earlier. Checkouts fell by about the same share.', claims: ['record:ga4:2026-12-09', 'record:ga4:2026-12-02'] },
    { id: 'payments', checked: 'Payments taken by Razorpay', why: 'If payments were failing, less money would come in.',
      learned: 'Razorpay took ₹3,24,000, exactly what your store counted. Eight payments failed, against 11 a week earlier.', claims: ['c2', 'c3', 'c4'] },
    { id: 'records', checked: 'Razorpay payments against store orders', why: 'The store and Razorpay should agree on who has paid.',
      learned: 'They agree. All 162 payments belong to orders that your store counts as paid.', claims: ['c5', 'c6'] },
    { id: 'messages', checked: 'The messages Razorpay sends the store', why: 'The store marks an order paid when Razorpay tells it to.',
      learned: 'Every payment message arrived.', claims: ['c7'] },
  ],
  findings: [
    { id: 'orders-match', text: 'Every payment Razorpay took matches an order that your store counts as paid.', claim: 'c5' },
    { id: 'visits', text: 'Your store had 2,880 visits on 9 December.', claim: 'record:ga4:2026-12-09' },
    { id: 'visits-before', text: 'It had 4,000 visits on the same day a week earlier.', claim: 'record:ga4:2026-12-02' },
    { id: 'cause', text: 'Your store probably took less money because fewer people visited it.', claim: 'cause' },
    { id: 'why-fewer', text: 'Why fewer people visited your store on 9 December.', claim: null },
  ],
  evidence: evidenceOf({ calls: CALLS, ...PROPOSAL }),
  proposal: null,
  branches: {
    monitor: { follows: null, applied: [], connection_repaired: false, newly_stuck: { orders: 0, paise: 0 }, windows: [followUp(NOW, 41850000), followUp(NOW + DAY, 44100000)] },
  },
});
export const noChangeText = () => incidentText(noChange());
save(import.meta.url, NO_CHANGE, noChangeText);
