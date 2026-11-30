// Ticket 10a: the five checks (section 3 decisions 2-3, spec F9). Each reads the backend for a window of unix seconds
// under 7 days, cut at now, and for the same hours 7 days earlier, both as of now, and answers counts and rupees in
// rows: no record ids, no booleans, no thresholds, no cause words (the verdict lint reads the whole result). The
// agent may run them, and the checklist baseline (ticket 13) runs the same ones, so both read the same numbers. The
// week before is null where it starts before the store's first order: the world has 8 days of history before its
// first "now", and a zero there would read as a collapse.
import { requireThat } from '../../db/benchmark/contracts.mjs';
import { canonicalJson } from '../canonical.mjs';
import { storeTime } from '../world.mjs';
import { WINDOW, badRequest, defineTool, fail, ist, note, ok } from './core.mjs';
import { paymentEntity } from './razorpay.mjs';

const WEEK = 7 * 86400, PAGE = 100, EPOCH = 946684800;
const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

// Every record of a Razorpay-style collection in [from, to], as of now.
async function drain(list, from, to) {
  const out = [];
  for (let skip = 0; ; skip += PAGE) {
    const reply = await list({ from, to, count: PAGE, skip });
    requireThat(reply.ok, `check: the backend refused a collection: ${reply.error?.description}`);
    out.push(...reply.body.items);
    if (reply.body.items.length < PAGE) return out;
  }
}
// Every WooCommerce order placed in [from, to], as of now.
async function orders(backend, from, to) {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const reply = await backend.wcListOrders({ after: storeTime(from), before: storeTime(to), per_page: PAGE, offset });
    requireThat(reply.ok, `check: the backend refused an order list: ${reply.error?.message}`);
    out.push(...reply.body);
    if (reply.body.length < PAGE) return out;
  }
}

// Rows of { keys, paise }, counted: one { keys, count, paise } per distinct keys.
function tally(records) {
  const rows = new Map();
  for (const { keys, paise } of records) {
    const row = rows.get(canonicalJson(keys)) ?? { keys, measures: { count: 0, paise: 0 } };
    row.measures.count += 1;
    row.measures.paise += paise;
    rows.set(canonicalJson(keys), row);
  }
  return rows;
}
const money = ({ count, paise }) => ({ count, inr: paise / 100 });
const ZERO = { count: 0, paise: 0 };

// A check: `measure(backend, from, to, now)` answers a Map of canonical keys to { keys, measures } for one window;
// `show` turns measures into what the row shows, and `zero` is the measures of a window with no such records.
function check({ name, description, measure, show = money, zero = ZERO }) {
  return defineTool({
    name, description, authored: true, schema: object({ ...WINDOW }),
    handler: async (args, { backend, now }) => {
      const at = { from: ist(args.from), to: ist(args.to) };
      if (args.from > args.to) {
        return fail(badRequest('from must be at or before to', 'from'), note('window_order', { tool: name, ...at, start: 'from', end: 'to' }));
      }
      if (args.to - args.from >= WEEK) return fail(badRequest('The window must be under 7 days', 'to'), note('check_span', { tool: name, start: 'from', end: 'to' }));
      if (args.from > now) return ok({ window: at, week_before: null, rows: [] }, note('window_future', { ...at, now: ist(now), start: 'from' }));
      const from = args.from, to = Math.min(args.to, now);
      const oldest = await backend.wcListOrders({ after: storeTime(EPOCH), before: storeTime(now), per_page: 1, offset: 0 });
      requireThat(oldest.ok, `check: the backend refused an order list: ${oldest.error?.message}`);
      const first = oldest.body[0]?.created_at;
      const span = { from: ist(from), to: ist(to) };
      const current = await measure(backend, from, to, now);
      const before = first !== undefined && first <= from - WEEK ? await measure(backend, from - WEEK, to - WEEK, now) : null;
      const keys = [...new Set([...current.keys(), ...(before?.keys() ?? [])])].sort();
      const rows = keys.map(k => ({ ...(current.get(k) ?? before.get(k)).keys,
        window: show(current.get(k)?.measures ?? zero), week_before: before && show(before.get(k)?.measures ?? zero) }));
      const noteText = before ? note('check', { ...span, now: ist(now) })
        : note('check_no_history', { ...span, now: ist(now), first: first === undefined ? ist(now) : ist(first) });
      return ok({ window: span, week_before: before && { from: ist(from - WEEK), to: ist(to - WEEK) }, rows }, noteText);
    },
  });
}

// The minutes from a payment's creation to its payment.authorized event, in fixed bands.
const BANDS = [[600, 'under 10 min'], [3600, '10 to 60 min'], [21600, '1 to 6 h'], [Infinity, 'over 6 h']];
const band = seconds => BANDS.find(([limit]) => seconds < limit)[1];
const minutes = seconds => Math.round(seconds / 6) / 10;
const median = sorted => (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
const RAZORPAY_ORDER = /Razorpay OrderId: (order_[0-9A-Za-z]{14})/;

export const CHECK_TOOLS = Object.freeze([
  check({
    name: 'store_revenue',
    description: 'WooCommerce orders in a window of unix seconds under 7 days, cut at now: those placed in it, by their status as of now, and those paid in it (by when each was paid), with rupees; beside the same hours 7 days earlier. Counts only.',
    measure: async (backend, from, to, now) => {
      // An order is paid within 7 days of being placed in this world, so a week's look back finds every one paid in the window.
      const placed = (await orders(backend, from, to)).map(o => ({ keys: { orders: 'placed', woocommerce_status: o.status }, paise: o.total_paise }));
      const paid = (await orders(backend, from - WEEK, Math.min(to, now))).filter(o => o.paid_at >= from && o.paid_at <= to)
        .map(o => ({ keys: { orders: 'paid', woocommerce_status: o.status }, paise: o.total_paise }));
      return tally([...placed, ...paid]);
    },
  }),
  check({
    name: 'payment_outcomes',
    description: 'Razorpay payments created in a window of unix seconds under 7 days, cut at now, counted by method and by status as of now, with rupees; beside the same hours 7 days earlier.',
    measure: async (backend, from, to) => tally((await drain(backend.fetchAllPayments, from, to)).map(p => {
      const entity = paymentEntity(p);
      return { keys: { method: entity.method, status: entity.status }, paise: entity.amount };
    })),
  }),
  check({
    name: 'compare_records',
    description: 'WooCommerce orders placed in a window of unix seconds under 7 days, cut at now, counted by their WooCommerce status and the status of the Razorpay payment on their Razorpay order (the order note names it), both as of now, with rupees; beside the same hours 7 days earlier.',
    measure: async (backend, from, to, now) => {
      const payments = new Map((await drain(backend.fetchAllPayments, from, now)).map(p => [p.order_id, paymentEntity(p)]));
      const records = [];
      for (const order of await orders(backend, from, to)) {
        // One notes read per order: cheap in memory; a network backend needs another join first.
        const notes = await backend.wcOrderNotes(order.woo_id);
        requireThat(notes.ok, `check: the backend refused order notes: ${notes.error?.message}`);
        const rzp = notes.body.map(n => RAZORPAY_ORDER.exec(n.note)?.[1]).find(Boolean);
        records.push({ keys: { woocommerce_status: order.status, razorpay_status: payments.get(rzp)?.status ?? 'no payment' }, paise: order.total_paise });
      }
      return tally(records);
    },
  }),
  check({
    name: 'late_authorizations',
    description: 'Razorpay payments created in a window of unix seconds under 7 days, cut at now, that have reached authorized, counted by method and by the time from creation to their payment.authorized webhook event (under 10 min, 10 to 60 min, 1 to 6 h, over 6 h, or no such event in the log), with rupees; beside the same hours 7 days earlier.',
    measure: async (backend, from, to, now) => {
      const authorizedAt = new Map((await drain(backend.fetchWebhookDeliveries, from, now))
        .filter(d => d.event === 'payment.authorized').map(d => [d.entity_id, d.created_at]));
      return tally((await drain(backend.fetchAllPayments, from, to)).filter(p => p.status !== 'created' && p.status !== 'failed').map(p => ({
        keys: { method: p.method, authorized_after: authorizedAt.has(p.id) ? band(authorizedAt.get(p.id) - p.created_at) : 'no event' },
        paise: p.amount_paise,
      })));
    },
  }),
  check({
    name: 'webhook_delivery_stats',
    description: 'Webhook deliveries for events created in a window of unix seconds under 7 days, cut at now, by event: delivered on the first attempt, delivered after retries, not delivered yet, and minutes from the event to delivery (median and max); beside the same hours 7 days earlier.',
    zero: [],
    measure: async (backend, from, to) => {
      const rows = new Map();
      for (const d of await drain(backend.fetchWebhookDeliveries, from, to)) {
        const row = rows.get(canonicalJson({ event: d.event })) ?? { keys: { event: d.event }, measures: [] };
        row.measures.push(d);
        rows.set(canonicalJson({ event: d.event }), row);
      }
      return rows;
    },
    show: deliveries => {
      const landed = deliveries.map(d => ({ d, at: d.attempts.findIndex(a => a.response_code < 300) })).filter(x => x.at >= 0);
      const waits = landed.map(({ d, at }) => d.attempts[at].at - d.created_at).sort((a, b) => a - b);
      return { deliveries: deliveries.length, delivered_first_try: landed.filter(x => x.at === 0).length,
        delivered_after_retries: landed.filter(x => x.at > 0).length, not_delivered: deliveries.length - landed.length,
        median_minutes_to_delivery: waits.length ? minutes(median(waits)) : null, max_minutes_to_delivery: waits.length ? minutes(waits.at(-1)) : null };
    },
  }),
]);
