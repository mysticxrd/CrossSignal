// The E1 baseline world (ticket 03; spec fixes F2 and F7): GA4 merch-store days 2 Nov to 13 Dec 2020, shifted
// 313 whole weeks into 2026, turned into hourly orders and Razorpay payments whose daily total equals GA4's daily
// revenue in INR to the paisa. Every generator constant lives in WORLD_VERSION, which the world hash covers, so a
// change to any of them is a new world version (ADR 0001). Randomness comes only from a PRNG seeded by
// (world version, seed); Math.random is never used.
import { createHash } from 'node:crypto';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { canonicalJson } from './canonical.mjs';
import { MESSAGE_BANK } from './message-bank.mjs';

export { canonicalJson };

const DAY = 86400;
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

// Every cause that turns on the webhook: the share of payments, by method, whose customer never comes back to the
// browser (a UPI app most often leaves it behind), so only the webhook reaches the store. The plugin's cron job acts
// on a delivery store.plugin_cron_s later.
// Razorpay's error when the issuing bank or UPI's switch fails the payment: a background failure's or an outage's.
const BANK_ERROR = { code: 'BAD_REQUEST_ERROR', description: 'Payment failed due to a technical error at the bank', source: 'bank',
  step: 'payment_authorization', reason: 'bank_technical_error' };
const WEBHOOK_ONLY = { webhook_only_pct: [['upi', 55], ['card', 25], ['netbanking', 35], ['wallet', 35]] };

export const WORLD_VERSION = freeze({
  // 2: the trigger's drop and re-arm settings joined the version (ticket 04).
  // 3: Razorpay order ids, capture settings and the webhook (ticket 08).
  // 4: the WooCommerce store: its site, plugins, ids and customers (ticket 09).
  // 5: order statuses, the plugin's order notes and causes, the first being #670 (ticket 05a), on that store.
  // 6: GA4's daily funnel counts and the store's deploy log (ticket 09 part 2).
  // 7: customer messages: background ones in every world, and a cause's from its bank (ticket 05d).
  // 8: the webhook subscribes refund.created as the plugin registers it, the plugin's cron joins the store, and
  //    decoys, the first being #664 (ticket 05e).
  // 9: the plugin repository's issues, which search_plugin_issues serves (ticket 09 part 2).
  // 10: late authorization, a payment's failed attempt, and a 12-minute auto-capture timeout (ticket 05b).
  // 11: the webhook disabled or delayed, and the delivery attempts they make (ticket 05c).
  // 12: background payment failures in every world, and a UPI outage (ticket 06b).
  // 13: a traffic drop (ticket 06c).
  // 14: a bad deploy that breaks the payment step for one segment (ticket 06d).
  id: 'e1-world-14',
  // `funnel` maps ga4_run_report's metric names to GA4 CSV columns. The CSV counts sessions that began checkout, not
  // events, so checkouts is that session count. Its add-to-cart column is empty on 18 of the 42 days, so it is left out.
  ga4: { from: '2020-11-02', to: '2020-12-13', orders: 'transaction_ids', revenue: 'revenue_usd',
    funnel: { sessions: 'sessions', checkouts: 'sessions_begin_checkout' } },
  shift_days: 2191, // 313 weeks: 2 Nov 2020 (Mon) becomes 2 Nov 2026 (Mon)
  utc_offset_s: 19800, // the merchant's clock is IST; each GA4 day is one IST calendar day
  usd_inr_paise: 8800, // one fixed round rate, ₹88.00 a US dollar, not a market quote
  future_days: 7, // F7: every possible "now" has 7 full GA4 days after it
  trigger_lookback_days: 8, // ADR 0008: trailing 24 h against the same 24 h 7 days earlier
  trigger_drop_pct: 25, // ADR 0008: a crossing is the trailing 24 h at least 25% below its comparison
  trigger_rearm_pct: 10, // section 8 decision 5: a dip re-arms once the trailing 24 h is back within 10%
  sale: { name: 'Sale week', from: '2026-11-23', to: '2026-11-30' },
  first_order_id: 10001,
  // Razorpay's capture settings page, "Auto-capture + Manual Capture Timeouts": a payment authorized within 12
  // minutes (the minimum) of its creation is captured at once; one authorized later, as a late authorization is,
  // waits for the merchant to capture it until 3 days (the default and the maximum), and is auto-refunded after, at
  // normal speed. The webhook carries the plugin's default events (woo-razorpay.php $defaultWebhookEvents:
  // payment.authorized and refund.created) and order.paid.
  capture: { automatic: true, auto_capture_timeout_minutes: 12, manual_capture_timeout_minutes: 4320,
    refund_automatically: true, refund_speed: 'normal' },
  webhook: { url: 'https://merch-store.example/wp-admin/admin-post.php?action=rzp_wc_webhook', active: true,
    events: ['order.paid', 'payment.authorized', 'refund.created'] },
  // The WooCommerce side. Versions are a plausible store's, not a claim about any release; WooCommerce 10.6.2 is
  // the "WC tested up to" of Razorpay's plugin 4.8.10, whose header names it "1 Razorpay" and whose gateway is
  // id "razorpay", default title "UPI, Cards, NetBanking". A plugin's `updates` ([{ at, version }], oldest first)
  // is where a cause installs another version; the baseline has none.
  store: {
    home_url: 'https://merch-store.example', wp_version: '6.8.2', currency: 'INR', payment_method: 'razorpay',
    payment_method_title: 'UPI, Cards, NetBanking', first_item_id: 1, first_note_id: 1,
    // The plugin saves a payment.authorized webhook and its cron job processes it minutes later
    // (includes/razorpay-webhook.php saveWebhookEvent); refund.created it handles on arrival.
    plugin_cron_s: [60, 600],
    plugins: [
      { plugin: 'woocommerce/woocommerce.php', name: 'WooCommerce', version: '10.6.2', url: 'https://woocommerce.com/',
        author_name: 'Automattic', updates: [] },
      { plugin: 'woo-razorpay/woo-razorpay.php', name: '1 Razorpay', version: '4.8.6', url: 'https://razorpay.com',
        author_name: 'Team Razorpay', updates: [] },
    ],
    // The store's code, plugins included, lives in one GitHub repository, and each push to main deploys it, so a
    // plugin update is a deploy too (e1/store.mjs adds one per update). These are the baseline's own: theme and
    // content changes that move no plugin version, at store times (IST).
    deployer: 'merch-store-ops', first_deploy_id: 1840000101,
    deploys: [
      ['2026-11-04T16:10:00', 'Theme: tighten the product grid spacing on mobile'],
      ['2026-11-12T11:45:00', 'Theme: add a size guide link to apparel pages'],
      ['2026-11-20T18:30:00', 'Theme: sale-week banner and countdown'],
      ['2026-11-23T00:05:00', 'Content: home page shows the sale-week collection'],
      ['2026-11-27T15:20:00', 'Theme: fix the cart drawer overlapping the header on small screens'],
      ['2026-12-01T10:00:00', 'Content: take down the sale-week banner'],
      ['2026-12-08T12:30:00', 'Theme: footer newsletter form copy'],
    ].map(([at, description]) => ({ at, description })),
  },
  // The Razorpay plugin's GitHub issues, for search_plugin_issues. #670 and #664 keep their public numbers and links;
  // every title and body is written for E1 from the public reports' symptoms, not copied, and the other issues, their
  // numbers and every time are E1's own. They are the same in every case, so finding one is not evidence by itself.
  // Times are IST; `comments` holds each comment's time, `closed` is null while an issue is open.
  plugin_issues: {
    repo: 'razorpay/razorpay-woocommerce',
    issues: [
      [652, 'Checkout modal does not open on iOS Safari in private browsing', ['bug'], '2026-08-12T11:20:00', '2026-09-02T17:45:00',
        ['2026-08-13T09:10:00', '2026-09-02T17:40:00'], 'On an iPhone with private browsing on, tapping Pay greys the page out and the Razorpay modal never appears. Normal browsing works. The console shows a storage access error before the checkout script loads. Plugin 4.8.5, WooCommerce 10.1.'],
      [658, 'PHP 8.3: deprecated dynamic property notices on the settings page', ['bug'], '2026-09-03T15:05:00', '2026-10-11T12:00:00',
        ['2026-09-05T10:30:00'], 'With PHP 8.3 and WP_DEBUG on, opening the Razorpay payment settings logs "Creation of dynamic property is deprecated" several times. Payments still work, but the debug log fills quickly on a busy store.'],
      [661, 'Webhook secret field is emptied when the settings page is saved again', ['bug'], '2026-09-21T18:40:00', null,
        ['2026-09-24T11:15:00', '2026-10-30T16:00:00'], 'Saving the Razorpay settings a second time without retyping the webhook secret saves the field empty. After that the store rejects webhook calls until the secret is entered again. We noticed a day late, because orders paid in the browser still went through.'],
      [664, 'Refund handled before a late authorization leaves the order Processing', ['bug'], '2026-10-02T13:25:00', null,
        ['2026-10-03T10:00:00', '2026-10-06T19:30:00'], 'Plugin 4.8.7. A payment was authorized late, after the customer had given up, and we refunded it from the Razorpay dashboard. The refund event reached the store before the delayed authorization. The plugin applied the refund first, then the authorization marked the order Processing, so WooCommerce shows a paid order for money already returned. When the authorization arrives first, the order ends Refunded as expected.'],
      [666, 'Partial refund from the order screen writes the full amount in the order note', ['bug'], '2026-10-09T10:50:00', '2026-11-03T14:00:00',
        ['2026-10-10T12:00:00'], 'Refunding Rs 500 of a Rs 1,499 order from the WooCommerce order screen refunds Rs 500 at Razorpay, but the order note says the full Rs 1,499 was refunded. The refund itself is right; only the note is wrong.'],
      [667, 'Affordability widget overlaps the add-to-cart button in block themes', ['bug'], '2026-10-14T16:30:00', '2026-11-19T11:10:00',
        ['2026-10-15T09:45:00', '2026-11-19T11:05:00'], 'With a block theme and the affordability widget on, the EMI line sits on top of the add-to-cart button on mobile product pages, so shoppers tap the widget instead. Classic themes are fine.'],
      [668, 'Show the UPI app used in the payment note', ['enhancement'], '2026-10-20T12:15:00', null,
        [], 'It would help support if the payment successful note also named the UPI app the customer paid with, so we could answer "which app did I use" without opening the dashboard.'],
      [670, 'Authorized payments end up Failed after the webhook job when Payment Action is Authorize', ['bug'], '2026-10-28T19:05:00', null,
        ['2026-10-29T10:20:00', '2026-11-04T15:45:00'], 'Plugin 4.8.8 with Payment Action set to Authorize. Some orders show Failed although Razorpay shows the payment Authorized. It happens when the customer never comes back to the site after paying, often with UPI, so only the webhook reaches the store: the scheduled job that processes it marks the order Failed. Orders whose customer returns to the thank-you page are marked paid. The Failed orders are never captured, so their payments are refunded when the capture window ends.'],
      [672, 'Magic Checkout adds the shipping fee twice for cash on delivery', ['bug'], '2026-11-06T14:40:00', null,
        ['2026-11-08T11:30:00'], 'With Magic Checkout on, choosing cash on delivery shows the shipping fee once in the summary, but the WooCommerce order total includes it twice. Prepaid orders are right.'],
      [675, 'Settings page takes 20 seconds to load with HPOS and many orders', ['bug'], '2026-11-26T12:30:00', null,
        [], 'Since turning on HPOS, the Razorpay settings page runs a slow query over every order and takes about 20 seconds to open on a store with 200k orders. Checkout speed is not affected.'],
    ].map(([number, title, labels, opened, closed, comments, body]) => ({ number, title, labels, opened, closed, comments, body })),
  },
  // Guest checkout: each order's billing name, email and phone come from customerFor.
  customers: {
    first: ['Aarav', 'Ananya', 'Arjun', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Meera', 'Vikram', 'Sneha', 'Aditya', 'Priya',
      'Karan', 'Neha', 'Rahul', 'Pooja', 'Siddharth', 'Ritika', 'Varun', 'Tanvi'],
    last: ['Sharma', 'Iyer', 'Patel', 'Reddy', 'Nair', 'Gupta', 'Menon', 'Singh', 'Rao', 'Joshi', 'Das', 'Kulkarni',
      'Mehta', 'Pillai', 'Chatterjee', 'Bose', 'Verma', 'Shetty', 'Agarwal', 'Kapoor'],
  },
  // The notes an order gets, in the order they are written: WooCommerce's own status-change note, and the
  // Razorpay plugin's (woo-razorpay.php updateOrder() at 4.8.8, d8138d7). {payment_id} is the Razorpay payment id.
  order_notes: {
    processing: ['Order status changed from Pending payment to Processing.', 'Razorpay payment successful <br/>Razorpay Id: {payment_id}'],
    failed: ['Payment Failed. Please check Razorpay Dashboard. <br/> Razorpay Id: {payment_id}', 'Transaction Failed: The payment has failed.<br/>',
      'Order status changed from Pending payment to Failed.'],
    // The checkout's failure callback when Razorpay times the payment out: the plugin's failure note with Razorpay's
    // error description, and no payment id, as the bank never answered, then WooCommerce's status note.
    timed_out: ['Transaction Failed: Payment was not completed on time.<br/>', 'Order status changed from Pending payment to Failed.'],
    // The same callback when the bank or the customer declines: Razorpay's error description, then the status note.
    declined: ['Transaction Failed: {description}<br/>', 'Order status changed from Pending payment to Failed.'],
  },
  // Ordinary payment failures, in every world (ticket 06b): checkouts whose payment the customer or the bank
  // declines, and which the customer then abandons, so the order ends Failed and is never paid. pct is the share of a
  // method's payments that fail; failed_after_s the seconds from the payment's creation to its failure, callback_s
  // from the failure to the store's Failed status. The errors are Razorpay's error fields, weighted; the bank's error
  // is the one an outage gives, so the error alone does not name an outage, only how often it comes.
  background_failures: { pct: [['upi', 8], ['card', 6], ['netbanking', 10], ['wallet', 5]], failed_after_s: [20, 300], callback_s: [2, 30],
    errors: [
      [{ code: 'BAD_REQUEST_ERROR', description: 'Payment processing cancelled by user', source: 'customer', step: 'payment_authentication', reason: 'payment_cancelled' }, 35],
      [{ code: 'BAD_REQUEST_ERROR', description: 'Payment failed because the customer could not authenticate', source: 'customer', step: 'payment_authentication', reason: 'authentication_failed' }, 25],
      [{ code: 'BAD_REQUEST_ERROR', description: 'Payment failed due to insufficient balance in the account', source: 'customer', step: 'payment_authorization', reason: 'insufficient_funds' }, 20],
      [BANK_ERROR, 20],
    ] },
  causes: {
    // razorpay-woocommerce issue #670: on 4.8.8 with Payment Action "Authorize", payments stay authorized, and an
    // order whose payment reaches the store only through the webhook is marked Failed by the webhook's cron job; an
    // order the browser callback reaches is marked paid. The merchant captures the paid orders from the dashboard
    // when packing them; the Failed ones are never packed, so Razorpay refunds them when the capture window ends.
    plugin_670: { plugin_version: '4.8.8', payment_action: 'authorize', ...WEBHOOK_ONLY, merchant_capture_s: [7200, 93600] },
    // Late authorization, as Razorpay's docs describe it, with no plugin fault: the bank does not answer, Razorpay
    // marks the payment failed after 10 minutes, the checkout tells the store, which marks the order Failed, and
    // Razorpay's polling finds the payment successful minutes to hours later, when it turns authorized. late_pct is
    // the share of payments, by method, whose bank answers late (UPI's most often). This world assumes the store
    // leaves the Failed order as it is when payment.authorized arrives, and the merchant, seeing a Failed order,
    // never packs or captures it, so Razorpay refunds it when the capture window ends. The public plugin's
    // paymentAuthorized() (includes/razorpay-webhook.php) skips an order only when needs_payment() is false, which
    // WooCommerce says it is not for a Failed one, so the real plugin would likely recover the order: the
    // assumption is the design's (ticket 05b), not the plugin's.
    late_authorization: { late_pct: [['upi', 60], ['card', 20], ['netbanking', 30], ['wallet', 10]],
      bank_timeout_s: 600, callback_s: [2, 30], authorized_after_s: [300, 21600],
      error: { code: 'BAD_REQUEST_ERROR', description: 'Payment was not completed on time.', source: 'customer',
        step: 'payment_authentication', reason: 'payment_timed_out' } },
    // The webhook disabled (Razorpay's webhook docs, tests/fixtures/razorpay-docs.json): from the cause's start a
    // security rule on the store answers Razorpay's webhook POSTs 403, while the customer's browser still gets
    // through. Razorpay retries each failed delivery with exponential backoff (the docs give no intervals; these
    // double from 5 minutes) for 24 h from the event, and once failures have run 24 h from the first it disables the
    // webhook and sends nothing more. Payments still auto-capture; an order only the webhook would have marked paid
    // stays Pending payment.
    webhook_disabled: { ...WEBHOOK_ONLY, response_code: 403, disable_after_s: 86400,
      retry_after_s: [0, 300, 900, 2100, 4500, 9300, 18900, 38100, 76500] },
    // The webhook delayed: from the cause's start Razorpay's webhook sender stalls for stall_s, then sends the
    // backlog oldest first, catching up at drain_s_per_hour (an hour of backlog goes out in that many seconds). Each
    // delivery is answered 200 on its first attempt, so the orders only the webhook marks paid turn paid hours late,
    // and the dip heals once the backlog has gone.
    webhook_delayed: { ...WEBHOOK_ONLY, stall_s: [86400, 115200], drain_s_per_hour: 300 },
    // A UPI outage: from the cause's start, for span_s, the banks behind UPI decline fail_pct of its payments with the
    // bank's error, and the customers give up, so those orders end Failed as a background failure's does. Nothing is
    // held, so nothing can be recovered; the merchant can only tell customers. Other methods go on as before.
    upi_outage: { method: 'upi', fail_pct: 85, span_s: [36000, 57600], error: BANK_ERROR },
    // A traffic drop: from the cause's start to the world's end, a drawn drop_pct of the store's visitors never
    // arrive (a paused ad campaign, a lost search ranking), so their checkouts, paid or failed, are never placed and
    // GA4's sessions and checkouts from then fall by the same share. Payments behave as in the baseline, so the store, Razorpay
    // and the webhook agree, and nothing is to recover: the merchant can only look at where the traffic went.
    traffic_drop: { drop_pct: [35, 60] },
    // A bad deploy: one code deploy, at the cause's start, breaks the payment step for one segment of customers,
    // drawn from `segments` (an order's device, or its payment method), until it is rolled back. Those customers
    // still place their orders, and the plugin still creates each one's Razorpay order, but the pay button does
    // nothing, so no payment is ever created and the order stays Pending payment; the customer gives up rather than
    // switch device or method. GA4's sessions and checkouts are as before; its purchases fall. Each segment is one
    // most orders are in, so breaking it moves revenue, and its deploy reads as a routine change.
    bad_deploy: { segments: [
      { device: 'mobile', deploy: 'Theme: one-page checkout on mobile' },
      { method: 'upi', deploy: 'Checkout: show UPI apps as buttons on the payment step' },
    ] },
  },
  decoys: {
    // razorpay-woocommerce issue #664 (reported on 4.8.7): a refund.created that arrives before the plugin's cron has
    // processed the payment's authorization is dropped, as the order still needs payment, and the cron then marks the
    // order Processing, so WooCommerce keeps a refunded order as paid. Here a customer who never came back to the
    // browser cancels at once and the merchant refunds from the dashboard in those minutes: `orders` of them, from
    // payments in the `span_s` after the decoy starts, each refund at least `margin_s` after the capture and before
    // the cron runs.
    refund_664: { orders: [2, 5], span_s: 86400, margin_s: 30 },
  },
  // Customer messages (section 1 decision 8). Background ones arrive about per_day a day, at the hours orders do,
  // from a customer who ordered in the recent_order_days before (waiting_days and delivered_days: see the bank's
  // background); a cause's affected customer writes with chance
  // cause_write_pct, cause_delay_s after noticing (log-uniform, so most write within hours). method_words are how a
  // customer names the payment method in a text.
  messages: { per_day: 3, recent_order_days: 14, waiting_days: 2, delivered_days: 4, cause_write_pct: 25, cause_delay_s: [600, 172800], max_chars: 280,
    method_words: { upi: 'UPI', card: 'card', netbanking: 'netbanking', wallet: 'wallet' }, bank: MESSAGE_BANK },
  order_spread_sigma: 0.6, // lognormal spread of order sizes within a day
  device: [['mobile', 80], ['desktop', 17], ['tablet', 3]],
  method: [['upi', 70], ['card', 20], ['netbanking', 6], ['wallet', 4]],
  // Relative orders per IST hour, 00 to 23.
  hours: [2, 1, 1, 0.5, 0.5, 0.8, 1.5, 2.5, 3.5, 4.5, 5, 5.5, 6, 6, 5.5, 5.5, 5.5, 6, 6.5, 7, 8, 8.5, 7, 4.5],
  catalog: [
    ['MS-0101', 'Sticker pack', 29900], ['MS-0102', 'Enamel pin', 39900], ['MS-0103', 'Ceramic mug', 49900],
    ['MS-0104', 'Crew socks', 59900], ['MS-0105', 'Keychain set', 69900], ['MS-0106', 'Dotted notebook', 79900],
    ['MS-0107', 'Steel bottle', 99900], ['MS-0108', 'Canvas tote', 119900], ['MS-0109', 'Baseball cap', 129900],
    ['MS-0110', 'Classic tee', 149900], ['MS-0111', 'Long-sleeve tee', 159900], ['MS-0112', 'Laptop sleeve', 179900],
    ['MS-0113', 'Desk lamp', 199900], ['MS-0114', 'Polo shirt', 229900], ['MS-0115', 'Sling bag', 249900],
    ['MS-0116', 'Hoodie', 299900], ['MS-0117', 'Fleece vest', 349900], ['MS-0118', 'Backpack', 399900],
    ['MS-0119', 'Rain jacket', 449900], ['MS-0120', 'Bluetooth speaker', 499900],
  ].map(([sku, name, price_paise]) => ({ sku, name, price_paise })),
});

const sha256 = text => createHash('sha256').update(text).digest();

// sfc32, seeded from SHA-256 of (world version, seed).
export function seededRandom(...parts) {
  const h = sha256(parts.map(String).join('|'));
  let [a, b, c, d] = [0, 4, 8, 12].map(i => h.readUInt32LE(i));
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
const weighted = (rng, pairs) => {
  let r = rng() * pairs.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of pairs) if ((r -= w) < 0) return value;
  return pairs.at(-1)[0];
};
const normal = rng => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
// Razorpay ids are a prefix + 14 base62 characters (section 3); ours are hash(world version, seed, prefix, index).
export function razorpayId(versionId, seed, index, prefix = 'pay') {
  let n = BigInt(`0x${sha256(`${versionId}|${seed}|${prefix}|${index}`).toString('hex')}`), out = '';
  for (let i = 0; i < 14; i++) { out += BASE62[Number(n % 62n)]; n /= 62n; }
  return `${prefix}_${out}`;
}

// WooCommerce's dates: ISO 8601 to the second with no offset, in the site's time (IST here) or, for `_gmt`
// fields, UTC. fromStoreTime reads either back to unix seconds, or NaN for anything that is not that form.
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
export const storeTime = (unix, offset = WORLD_VERSION.utc_offset_s) => new Date((unix + offset) * 1000).toISOString().slice(0, 19);
export function fromStoreTime(text, offset = WORLD_VERSION.utc_offset_s) {
  const t = STAMP.test(text) ? Date.parse(`${text}Z`) / 1000 : NaN;
  return Number.isInteger(t) && storeTime(t, 0) === text ? t - offset : NaN;
}

// A guest's billing details, from hash(world version, seed, order index), so ticket 05's messages can write as
// the same customer. Phones are 10 digits starting 6-9, as Indian mobiles are; emails use example.com and end in
// the order index, so no two orders share one and a message's address names one order.
export function customerFor(version, seed, index) {
  const h = sha256(`${version.id}|${seed}|customer|${index}`);
  const { first, last } = version.customers;
  const first_name = first[h[0] % first.length], last_name = last[h[1] % last.length];
  return { first_name, last_name, email: `${first_name}.${last_name}${index + 1}@example.com`.toLowerCase(),
    phone: `${6 + (h[3] % 4)}${String(h.readUInt32LE(4) % 1e9).padStart(9, '0')}` };
}

// The share of a day's traffic that has arrived `elapsed` seconds into it, by the hour weights orders are placed by.
export function dayShare(version, elapsed) {
  const hours = version.hours, h = Math.floor(elapsed / 3600), weight = hours.reduce((sum, w) => sum + w, 0);
  return (hours.slice(0, h).reduce((sum, w) => sum + w, 0) + (h < 24 ? hours[h] * (elapsed % 3600) / 3600 : 0)) / weight;
}

// GA4 date (YYYY-MM-DD) to its 2026 date and the unix second its IST day starts.
export function shiftDay(ga4Day, version = WORLD_VERSION) {
  const utc = Date.parse(`${ga4Day}T00:00:00Z`) / 1000 + version.shift_days * DAY;
  return { date: new Date(utc * 1000).toISOString().slice(0, 10), start: utc - version.utc_offset_s };
}

// One GA4 day's revenue and order count: revenue summed across device and medium rows in whole cents, then paise
// at the version's rate, rounded once per day.
export function ga4Days(rows = loadDaily(), version = WORLD_VERSION) {
  const byDay = new Map();
  for (const row of rows) {
    if (row.day < version.ga4.from || row.day > version.ga4.to) continue;
    const funnel = Object.entries(version.ga4.funnel);
    const day = byDay.get(row.day) ?? { ga4_day: row.day, cents: 0, orders: 0, funnel: Object.fromEntries(funnel.map(([m]) => [m, 0])) };
    day.cents += Math.round(row[version.ga4.revenue] * 100);
    day.orders += row[version.ga4.orders];
    for (const [metric, column] of funnel) day.funnel[metric] += row[column];
    byDay.set(row.day, day);
  }
  const days = [...byDay.values()].sort((x, y) => x.ga4_day.localeCompare(y.ga4_day));
  const span = (Date.parse(version.ga4.to) - Date.parse(version.ga4.from)) / 86400000 + 1;
  requireThat(days.length === span, `ga4 world: expected ${span} days, found ${days.length}`);
  return days.map(day => {
    requireThat(day.orders > 0 && day.cents > 0, `ga4 world: ${day.ga4_day} has no orders or no revenue`);
    return { ...day, ...shiftDay(day.ga4_day, version), revenue_paise: Math.round(day.cents * version.usd_inr_paise / 100) };
  });
}

// Split total paise into n parts by weight; floors plus largest remainders, so the parts sum to the total exactly.
export function splitPaise(total, weights) {
  const sum = weights.reduce((s, w) => s + w, 0);
  const shares = weights.map((w, i) => ({ i, exact: total * w / sum }));
  const parts = shares.map(s => Math.floor(s.exact));
  let left = total - parts.reduce((s, p) => s + p, 0);
  for (const s of [...shares].sort((x, y) => (y.exact % 1) - (x.exact % 1) || x.i - y.i)) {
    if (left-- <= 0) break;
    parts[s.i] += 1;
  }
  return parts;
}

// Catalog items until their list prices reach the order total; the overshoot is the order's discount.
function basket(rng, total, catalog) {
  const counts = new Map();
  let remaining = total;
  while (remaining > 0) {
    const fits = catalog.filter(item => item.price_paise <= remaining);
    const item = fits.length ? fits[Math.floor(rng() * fits.length)] : catalog.find(c => c.price_paise >= remaining);
    counts.set(item.sku, (counts.get(item.sku) ?? 0) + 1);
    remaining -= item.price_paise;
  }
  const items = catalog.filter(c => counts.has(c.sku)).map(c => ({ sku: c.sku, quantity: counts.get(c.sku),
    price_paise: c.price_paise }));
  const subtotal = items.reduce((s, it) => s + it.quantity * it.price_paise, 0);
  return { items, subtotal_paise: subtotal, discount_paise: subtotal - total };
}

// `traffic` ({ starts_at, drop_pct, rng }, a traffic drop's, from e1/case.mjs) takes away drop_pct of the checkouts
// placed from starts_at, before any gets an id, so the orders left are numbered as a store with fewer visitors
// numbers them. GA4's funnel counts stay GA4's: e1/analytics.mjs cuts them as of the case clock.
export function buildWorld({ seed, version = WORLD_VERSION, rows, traffic } = {}) {
  requireThat(seed !== undefined && seed !== null && String(seed) !== '', 'ga4 world: a seed is required');
  const rng = seededRandom(version.id, seed), failRng = seededRandom(version.id, seed, 'failures');
  const days = ga4Days(rows, version);
  const hourWeights = version.hours.map((w, h) => [h, w]);
  const drafts = [];
  for (const day of days) {
    const totals = splitPaise(day.revenue_paise,
      Array.from({ length: day.orders }, () => Math.exp(version.order_spread_sigma * normal(rng))));
    const dayOrders = totals.map(total => ({
      created_at: day.start + weighted(rng, hourWeights) * 3600 + Math.floor(rng() * 3600),
      total_paise: total, device: weighted(rng, version.device), method: weighted(rng, version.method),
      pay_s: 20 + Math.floor(rng() * 100), capture_s: 1 + Math.floor(rng() * 5),
      ...basket(rng, total, version.catalog),
    }));
    // Stable: ties keep draw order, paid drafts first.
    drafts.push(...[...dayOrders, ...failedDrafts(version, failRng, day, dayOrders)].sort((x, y) => x.created_at - y.created_at));
  }
  // Every draft from the drop's start draws once, lost or not, so one draft's draw never shifts another's.
  const placed = traffic ? drafts.filter(d => d.created_at < traffic.starts_at || traffic.rng() * 100 >= traffic.drop_pct) : drafts;
  // The WooCommerce order is placed first; its Razorpay payment follows and is auto-captured seconds later, when the
  // browser callback marks the order paid. A failed draft's payment fails instead, and the order with it.
  const orders = placed.map(({ pay_s, capture_s, method, failure, ...o }, index) => {
    const payment = { id: razorpayId(version.id, seed, index), order_id: razorpayId(version.id, seed, index, 'order'), method,
      amount_paise: o.total_paise, status: 'captured', created_at: o.created_at + pay_s, captured_at: o.created_at + pay_s + capture_s };
    const order = { index, woo_id: version.first_order_id + index, ...o, payment };
    if (failure) return failPayment(version, order, failure);
    const paid_at = payment.captured_at;
    return Object.assign(order, { status: 'processing', paid_at, notes: orderNotes(version, 'processing', payment.id, paid_at) });
  });
  const starts_at = days[0].start, ends_at = days.at(-1).start + DAY;
  const dayRecords = days.map(({ ga4_day, date, start, revenue_paise, orders: n, funnel }) => ({ ga4_day, date, start, revenue_paise, orders: n, funnel }));
  const messages = backgroundMessages(version, String(seed), days, orders);
  const saleStart = Date.parse(`${version.sale.from}T00:00:00Z`) / 1000 - version.utc_offset_s;
  const saleEnd = Date.parse(`${version.sale.to}T00:00:00Z`) / 1000 - version.utc_offset_s + DAY;
  return {
    version, seed: String(seed), starts_at, ends_at,
    days: dayRecords,
    orders, catalog: version.catalog,
    calendar: [{ kind: 'sale', name: version.sale.name, starts_at: saleStart, ends_at: saleEnd }],
    // A case's cause and decoy records (e1/case.mjs); a baseline has none, and only background messages.
    injection: null, messages,
    hash: worldHash({ version, seed: String(seed), days: dayRecords, injection: null, orders, messages }),
  };
}

// A day's failed checkouts, from their own stream of the seed, so the paid orders are drawn the same with or without
// them. Each paid order of a method brings a failed one with chance pct / (100 - pct), so failures are pct of the
// method's payments. A failed checkout is another customer's: its own hour, size, basket and device.
function failedDrafts(version, rng, day, paid) {
  const f = version.background_failures, pct = new Map(f.pct), hourWeights = version.hours.map((w, h) => [h, w]);
  const mean = day.revenue_paise / day.orders, out = [];
  for (const { method } of paid) {
    if (rng() * (100 - pct.get(method)) >= pct.get(method)) continue;
    const total = Math.max(1, Math.round(mean * Math.exp(version.order_spread_sigma * normal(rng))));
    out.push({ created_at: day.start + weighted(rng, hourWeights) * 3600 + Math.floor(rng() * 3600), total_paise: total,
      device: weighted(rng, version.device), method, pay_s: 20 + Math.floor(rng() * 100), capture_s: 0,
      failure: { error: weighted(rng, f.errors), after_s: between(rng, f.failed_after_s), callback_s: between(rng, f.callback_s) },
      ...basket(rng, total, version.catalog) });
  }
  return out;
}
const between = (rng, [lo, hi]) => lo + Math.floor(rng() * (hi - lo + 1));

// The payment fails after_s from its creation with `error`, and the checkout's callback marks the order Failed
// callback_s later; nothing is captured or paid. A background failure's draft and an outage's paid order both end so.
export function failPayment(version, order, { error, after_s, callback_s }) {
  const p = order.payment, failed_at = p.created_at + after_s;
  delete p.captured_at; delete order.paid_at;
  Object.assign(p, { status: 'failed', failed_at, error: { ...error } });
  return Object.assign(order, { status: 'failed', failed_at: failed_at + callback_s,
    notes: orderNotes(version, 'declined', p.id, failed_at + callback_s, error.description) });
}

// One message record, as list_messages serves it (ticket 09): the sender is the customer of `order`, and the text is
// a bank template filled from that order. order_ref is set only when the text names the order number.
export function writeMessage(version, seed, key, order, created_at, template, rng) {
  const item = order.items[Math.floor(rng() * order.items.length)];
  const text = template.replace(/\{(order|amount|item|method)\}/g, (_, field) => String({ order: order.woo_id,
    amount: Math.round(order.total_paise / 100), method: version.messages.method_words[order.payment.method],
    item: version.catalog.find(c => c.sku === item.sku).name }[field]));
  requireThat(text.length <= version.messages.max_chars, `messages: ${key} is over ${version.messages.max_chars} characters`);
  const { email, phone } = customerFor(version, seed, order.index);
  return { id: razorpayId(version.id, seed, key, 'msg'), created_at, email, phone, text,
    order_ref: template.includes('{order}') ? String(order.woo_id) : null };
}
export const sortMessages = messages => messages.sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

// Background messages: a Poisson count a day, each a bank text and then a sender the text fits, among customers whose
// order was placed in the recent_order_days before. They read the orders they are given, so a case draws them from
// its own orders after its cause (e1/case.mjs) and a delivered text needs a paid order. Their own stream of the seed,
// drawn the same with or without a cause: every message keeps its id, time and template, and only where the cause
// rules a sender out does the sender change (or, with no sender left, the message go).
export function backgroundMessages(version, seed, days, orders) {
  const rng = seededRandom(version.id, seed, 'messages', 'background'), m = version.messages;
  // A customer whose payment failed, or was never created, paid nothing, so writes none of these.
  const paid = o => o.payment.created_at !== undefined && o.payment.status !== 'failed';
  const fits = { any: (o, at) => paid(o) && o.created_at <= at - 3600, waiting: (o, at) => paid(o) && o.created_at <= at - m.waiting_days * DAY,
    delivered: (o, at) => o.paid_at !== undefined && o.paid_at <= at - m.delivered_days * DAY };
  const bank = Object.entries(m.bank.background).flatMap(([when, texts]) => texts.map(text => [fits[when], text]));
  const hourWeights = version.hours.map((w, h) => [h, w]), out = [];
  for (const day of days) {
    let count = -1;
    for (let p = 1; p > Math.exp(-m.per_day); p *= rng()) count += 1;
    for (let k = 0; k < count; k++) {
      const at = day.start + weighted(rng, hourWeights) * 3600 + Math.floor(rng() * 3600);
      const [fit, template] = bank[Math.floor(rng() * bank.length)];
      const senders = orders.filter(o => o.created_at > at - m.recent_order_days * DAY && fit(o, at));
      const order = senders[Math.floor(rng() * senders.length)], itemDraw = rng();
      if (order) out.push(writeMessage(version, seed, `background|${day.date}|${k}`, order, at, template, () => itemDraw));
    }
  }
  return sortMessages(out);
}

// The order notes of one outcome, all written at `at`.
export const orderNotes = (version, outcome, paymentId, at, description = '') =>
  version.order_notes[outcome].map(text => ({ created_at: at, note: text.replace('{payment_id}', paymentId).replace('{description}', description) }));

// Covers everything a case is built from and everything it holds (ADR 0001), so a changed injection is a new hash.
// `days` holds GA4's daily counts, which ga4_run_report serves; the rest of the world derives from these fields.
export function worldHash({ version, seed, days, injection, orders, messages }) {
  requireThat(Array.isArray(days) && Array.isArray(orders) && Array.isArray(messages), 'worldHash: days, orders and messages are required');
  return sha256(canonicalJson({ version, seed, days, injection, orders, messages })).toString('hex');
}

// Every hour that can become the frozen "now": the trigger's week-earlier window must lie inside GA4's days, and
// 7 full GA4 days must follow (F7). The last one is 7 Dec 2026 00:00 IST.
export function possibleNows(world) {
  const first = world.starts_at + world.version.trigger_lookback_days * DAY;
  const last = world.ends_at - world.version.future_days * DAY;
  requireThat(last >= first, 'ga4 world: too few GA4 days for a week before and 7 days after any "now"');
  return Array.from({ length: (last - first) / 3600 + 1 }, (_, h) => first + h * 3600);
}
