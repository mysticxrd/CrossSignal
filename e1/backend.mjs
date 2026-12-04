// The backend interface (section 3 item 12): what the tools, the executor and the verifier call, with the
// simulator behind it now and Razorpay/WooCommerce test mode later. Every method is async, as a network backend's
// would be. Every method answers as Razorpay's API does: { ok: true, http: 200, body } or
// { ok: false, http: 400, error }. A read's body is the raw record, with no tool envelope, projection or caps
// (section 6 item 2); a write's 200 means it has landed, and its 400 means nothing changed.
// Write methods take no idempotency key, because Razorpay capture and WooCommerce order updates have none.
import { requireThat } from '../db/benchmark/contracts.mjs';

// Reads (tickets 08 and 09) answer as of the case clock, which `now` gives in whole seconds. Razorpay lists take
// { from, to, count, skip } and answer a collection with no total; WooCommerce's take { after, before, status,
// per_page, offset } in site time and answer an array with X-WP-Total and X-WP-TotalPages in `headers`, and
// WooCommerce errors keep WooCommerce's { code, message, data } shape. listDeploys takes { per_page, offset } and
// answers GitHub deployments as of now; searchIssues takes { q, per_page, offset } and answers GitHub's issue search
// over the plugin's repository as of now; ga4Daily takes { start_date, end_date } (YYYY-MM-DD, store time) and
// answers the GA4 property's days that have begun, the day holding now cut at now. listMessages takes { from, to,
// order_ref, email, count, skip } and answers customer messages as of now in a Razorpay-style collection.
// Writes: capturePayment({ payment_id, amount_paise }) is Razorpay's capture; wcUpdateOrder(id, { status,
// transaction_id, meta_data }) is WooCommerce's PUT /orders/<id>, which marks an order paid. The config writes
// (ticket 18c): wcUpdatePlugin(plugin) installs the plugin's latest release, rollbackDeploy(deploy_id) deploys the
// code before that deploy, enableWebhook() sets Razorpay's webhook active. sendNotice({ key, order_id, template })
// sends one customer update to the order's billing email, and the notice store refuses a key it has seen (409);
// fetchNotice(key) reads one back.
export const BACKEND_METHODS = Object.freeze(['now', 'fetchPayment', 'fetchAllPayments', 'fetchOrderPayments', 'fetchAllRefunds',
  'fetchWebhook', 'fetchWebhookDeliveries', 'fetchCaptureSettings', 'wcListOrders', 'wcGetOrder', 'wcOrderNotes', 'wcSystemStatus',
  'listDeploys', 'searchIssues', 'ga4Daily', 'listMessages', 'fetchNotice', 'capturePayment', 'wcUpdateOrder', 'wcUpdatePlugin',
  'rollbackDeploy', 'enableWebhook', 'sendNotice']);

// The customer updates sendNotice can send.
export const TEMPLATES = Object.freeze(['order_confirmed', 'payment_retry', 'refund_on_its_way']);

// The Razorpay plugin's file, the plugin wcUpdatePlugin updates.
export const RAZORPAY_PLUGIN = 'woo-razorpay/woo-razorpay.php';

// The order meta entry a mark-paid writes, holding its op key: WooCommerce's PUT carries no idempotency key, so the
// key on the order is what proves, on a re-read, that the order was marked paid by this operation. It lives here,
// with the interface, because the executor writes it and the verifier, which may not import the executor, reads it.
export const META_KEY = '_crosssignal_op';

// Only the interface's methods, frozen: whoever holds a backend cannot reach the simulator's state or journal.
export function asBackend(impl) {
  return Object.freeze(Object.fromEntries(BACKEND_METHODS.map(name => {
    requireThat(typeof impl[name] === 'function', `backend: ${name} is missing`);
    return [name, async (...args) => impl[name](...args)];
  })));
}
