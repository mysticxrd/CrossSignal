// Ticket 11a: the kind of action and the rupees of a proposal (section 3 decisions 6-7, ADR 0003). The agent never
// labels its action or types an amount: code derives the kind from the set of effect types, and prices the targeted
// orders as the backend shows them at proposal time. The grader (ticket 12) prices the answer key's orders with the
// same functions, and the sum is answer-key.mjs's own, so a proposal, a key and a price_orders preview cannot disagree
// on what an order is worth.
import { requireThat } from '../../db/benchmark/contracts.mjs';
import { sumPaise } from '../answer-key.mjs';
// sumPaise lives outside e1/tools, so the toolset hash does not cover it; a change to it moves the committed
// development keys, which `run-e1-world-report.mjs --check` and CI refuse until they are regenerated.

// The six effects (section 3 decision 6). No replay, refund or cancel effect exists, so none can be proposed.
export const EFFECT_TYPES = Object.freeze(['capture_payments', 'mark_orders_paid', 'enable_webhook', 'update_plugin', 'rollback_deploy', 'notify']);
// Effects whose targets are WooCommerce orders; the others take no orders.
export const ORDER_EFFECTS = Object.freeze(['capture_payments', 'mark_orders_paid', 'notify']);

// A kind of action is one exact set of effect types. `notify` may join any kind with effects, since telling the
// targeted customers never changes what the fix is; alone it is its own kind (the outage's customer update, 06b).
// Any other set is "mixed", which the grader fails and nothing retries (spec step 3).
export const KINDS = Object.freeze({
  no_change: [],
  recover_payments: ['capture_payments', 'mark_orders_paid'],
  update_plugin_and_recover: ['capture_payments', 'mark_orders_paid', 'update_plugin'],
  // #670's other right fix (ticket 38, ADR 0011): undo the deploy that installed the broken plugin version.
  roll_back_and_recover: ['capture_payments', 'mark_orders_paid', 'rollback_deploy'],
  restore_webhook: ['enable_webhook', 'mark_orders_paid'],
  roll_back_deploy: ['rollback_deploy'],
  notify_customers: ['notify'],
});
const setKey = types => [...new Set(types)].sort().join('+');
const BY_SET = new Map(Object.entries(KINDS).map(([kind, types]) => [setKey(types), kind]));
requireThat(BY_SET.size === Object.keys(KINDS).length, 'pricing: two kinds share one set of effects');

export function kindOfAction(types) {
  requireThat(types.every(t => EFFECT_TYPES.includes(t)), `pricing: unknown effect in ${types}`);
  const core = types.filter(t => t !== 'notify');
  return BY_SET.get(setKey(core.length === 0 ? types : core)) ?? 'mixed';
}

// The Razorpay order the plugin wrote on the WooCommerce order at checkout (woo-razorpay.php createRazorpayOrderId).
const RAZORPAY_ORDER = /^Razorpay OrderId: (order_[0-9A-Za-z]{14})$/;

// One WooCommerce order as the backend shows it now: its status, total, and its Razorpay payment's status (null
// before a payment exists). The link is the one a person follows: the order's note, then that order's payments.
// Null when no such order exists as of now.
export async function orderState(backend, wooId) {
  const order = await backend.wcGetOrder(wooId);
  if (!order.ok) return null;
  const payment = await paymentOf(backend, wooId);
  return { woo_id: wooId, status: order.body.status, total_paise: order.body.total_paise, payment_status: payment?.status ?? null };
}

// The latest Razorpay payment of an existing WooCommerce order as the backend shows it now, or null before one
// exists. The approval record (ticket 17) reads it too, for the capture deadline and the target state.
export async function paymentOf(backend, wooId) {
  const notes = await backend.wcOrderNotes(wooId);
  requireThat(notes.ok, `pricing: the backend refused the notes of order ${wooId}`);
  const razorpayOrder = notes.body.map(n => RAZORPAY_ORDER.exec(n.note)?.[1]).find(Boolean);
  requireThat(razorpayOrder !== undefined, `pricing: order ${wooId} has no Razorpay order note`);
  const payments = await backend.fetchOrderPayments(razorpayOrder);
  requireThat(payments.ok, `pricing: the backend refused the payments of ${razorpayOrder}`);
  return payments.body.items.at(-1) ?? null;
}

// What one order brings in if the proposal runs on it now: its total when it ends paid with its payment captured,
// else nothing. Mark-paid needs the payment captured, already or by this proposal (section 5 decision 7); an order
// already paid, or whose payment failed, was refunded or does not exist yet, holds nothing to recover.
export function recoveredPaise(state, { capture, markPaid }) {
  const captured = state.payment_status === 'captured' || (capture && state.payment_status === 'authorized');
  return state.status !== 'processing' && markPaid && captured ? state.total_paise : 0;
}

// The rupees of `effects` ({ type, order_ids }) given `states`, a Map of every targeted order's state: the orders the
// money effects bring in, each once, summed as the answer key sums.
export function priceEffects(effects, states) {
  const targets = type => new Set(effects.filter(e => e.type === type).flatMap(e => e.order_ids));
  const capture = targets('capture_payments'), markPaid = targets('mark_orders_paid');
  const recovered = [...new Set([...capture, ...markPaid])].sort((a, b) => a - b).map(id => states.get(id))
    .filter(s => recoveredPaise(s, { capture: capture.has(s.woo_id), markPaid: markPaid.has(s.woo_id) }) > 0);
  return { recoverable_orders: recovered.map(s => s.woo_id), recoverable_paise: sumPaise(recovered) };
}

export async function orderStates(backend, ids) {
  const states = new Map();
  for (const id of [...new Set(ids)]) states.set(id, await orderState(backend, id));
  return states;
}

// A proposal's kind and price, read through `backend` as of its now; the propose tool has already checked that every
// targeted order exists. The approval record (ticket 17) and the grader (ticket 12) call this, not their own copy.
export async function priceProposal({ effects }, { backend }) {
  const states = await orderStates(backend, effects.flatMap(e => e.order_ids));
  requireThat([...states.values()].every(Boolean), 'pricing: a targeted order does not exist as of now');
  return { kind_of_action: kindOfAction(effects.map(e => e.type)), ...priceEffects(effects, states) };
}
