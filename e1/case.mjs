// A case (section 1 decisions 4, 6 and 9; ticket 05): the baseline world plus at most one cause and at most one
// decoy, each injected from the case seed. The world hash covers the injection record (ADR 0001), and the
// counterfactual check proves the case before any run: remove the cause and the dip goes; remove the decoy and the
// dip stays. Decision code: no wall clock, no Math.random.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { NEW_BUG_FIXES, NEW_BUG_INJECTORS, SAFE_CHANGE_INJECTORS, SAFE_FOR } from './new-bugs.mjs';
import { freezeNow, measure } from './trigger.mjs';
import { firstLanded, paymentEvents } from './webhook.mjs';
import { WORLD_VERSION, backgroundMessages, buildWorld, failPayment, orderNotes, possibleNows, razorpayId, seededRandom, sortMessages, worldHash, writeMessage } from './world.mjs';

const DAY = 86400;
// The trigger's hours run from the world's first IST midnight; IST is 5 h 30 min off UTC, so a unix hour is not one.
const hourOf = (world, t) => Math.floor((t - world.starts_at) / 3600);
const between = (rng, [lo, hi]) => lo + Math.floor(rng() * (hi - lo + 1));

// An order the store marked Failed at `at` while its payment is held authorized: never paid, never packed or
// captured, so Razorpay refunds the payment in full when the capture window ends.
function failedButHeld(world, order, outcome, at) {
  const v = world.version, p = order.payment;
  delete order.paid_at;
  Object.assign(order, { status: 'failed', failed_at: at, notes: orderNotes(v, outcome, p.id, at) });
  p.status = 'authorized';
  delete p.captured_at;
  p.refunds = [{ id: razorpayId(v.id, world.seed, order.index, 'rfnd'), amount_paise: p.amount_paise, status: 'processed',
    speed_requested: v.capture.refund_speed, speed_processed: v.capture.refund_speed,
    created_at: p.created_at + v.capture.manual_capture_timeout_minutes * 60 }];
}

// An order whose payment step never opened: only its Razorpay order, made when it was placed, remains.
function neverPaid(order) {
  const { id, order_id, method, amount_paise } = order.payment;
  delete order.paid_at; delete order.failed_at;
  Object.assign(order, { status: 'pending', notes: [], payment: { id, order_id, method, amount_paise } });
}

// Each injector changes the built world's records from the cause's start to the world's end (the hidden future days
// included, Fix F7) and returns what it did. Its randomness is its own stream of the case seed, so the baseline's
// orders are the same with or without it, and the counterfactual compares like with like.
const CAUSES = {
  plugin_670(world, { starts_at }, rng) {
    const v = world.version, c = v.causes.plugin_670, share = new Map(c.webhook_only_pct);
    const affected = [];
    for (const order of world.orders) {
      // The plugin acts when the payment reaches the store, so the payment's time decides, not the order's. A payment
      // that failed never reaches it.
      if (order.payment.created_at < starts_at || order.payment.status === 'failed') continue;
      const p = order.payment, viaWebhook = rng() * 100 < share.get(p.method);
      const cron = between(rng, v.store.plugin_cron_s), packed = between(rng, c.merchant_capture_s);
      if (!viaWebhook) { p.captured_at = p.created_at + packed; continue; } // paid by the callback, captured when packed
      // The webhook's cron job marks the order Failed (#670); the payment stays authorized until the capture window
      // ends and Razorpay refunds it.
      failedButHeld(world, order, 'failed', p.created_at + cron);
      affected.push(order.woo_id);
    }
    return { plugin_version: c.plugin_version, payment_action: c.payment_action, affected_orders: affected };
  },
  // No plugin is installed and the payment never goes straight to authorized: it is created, fails at the bank's
  // timeout (the failed attempt #670 never shows), and turns authorized later, after the store has marked the order
  // Failed with the checkout's timeout notes. The payment keeps both times and the error; the simulator shows each
  // state as of the case clock.
  late_authorization(world, { starts_at }, rng) {
    const c = world.version.causes.late_authorization, late = new Map(c.late_pct);
    const affected = [];
    for (const order of world.orders) {
      const p = order.payment;
      if (p.created_at < starts_at || p.status === 'failed') continue;
      // Every order draws the same three numbers, late or not, so one order's draw never shifts another's.
      const isLate = rng() * 100 < late.get(p.method), callback = between(rng, c.callback_s), after = between(rng, c.authorized_after_s);
      if (!isLate) continue;
      const failed = p.created_at + c.bank_timeout_s, capture = world.version.capture;
      // Authorized after the auto-capture timeout (or Razorpay would capture it) and inside the capture window.
      requireThat(failed + after > p.created_at + capture.auto_capture_timeout_minutes * 60
        && failed + after < p.created_at + capture.manual_capture_timeout_minutes * 60, 'case: a late authorization must fall between the capture timeouts');
      failedButHeld(world, order, 'timed_out', failed + callback);
      Object.assign(p, { failed_at: failed, authorized_at: failed + after, error: { ...c.error } });
      affected.push(order.woo_id);
    }
    return { affected_orders: affected };
  },
  // The webhook fails from the start; it is disabled once failures have run disable_after_s from the first, and the
  // orders only it would have marked paid stay pending.
  webhook_disabled(world, { kind, starts_at }, rng) {
    const c = world.version.causes.webhook_disabled;
    const first = Math.min(...world.orders.flatMap(o => paymentEvents(world.version, o.payment)).map(([, at]) => at).filter(at => at >= starts_at));
    const timeline = { response_code: c.response_code, first_failure_at: first, disabled_at: first + c.disable_after_s };
    return { ...timeline, affected_orders: webhookOnly(world, { kind, starts_at, ...timeline }, rng) };
  },
  // The sender stalls from the start; the orders only the webhook marks paid turn paid when the backlog reaches them.
  // healed_at: the last of them turns paid, and from then on the store is as the baseline has it.
  webhook_delayed(world, { kind, starts_at }, rng) {
    const timeline = { stalled_until: starts_at + between(rng, world.version.causes.webhook_delayed.stall_s) };
    const affected = webhookOnly(world, { kind, starts_at, ...timeline }, rng), late = new Set(affected);
    const healed_at = Math.max(timeline.stalled_until, ...world.orders.filter(o => late.has(o.woo_id)).map(o => o.paid_at));
    return { ...timeline, healed_at, affected_orders: affected };
  },
  // From the start, for a drawn span, the method's banks decline fail_pct of its payments with the bank's error, and
  // each order ends Failed as a background failure's does. A payment that failed anyway keeps its own error.
  upi_outage(world, { starts_at }, rng) {
    const v = world.version, c = v.causes.upi_outage, f = v.background_failures;
    const ends_at = starts_at + between(rng, c.span_s), affected = [];
    for (const order of world.orders) {
      const p = order.payment;
      if (p.created_at < starts_at || p.created_at >= ends_at || p.method !== c.method || p.status === 'failed') continue;
      const fails = rng() * 100 < c.fail_pct, after_s = between(rng, f.failed_after_s), callback_s = between(rng, f.callback_s);
      if (!fails) continue;
      failPayment(v, order, { error: c.error, after_s, callback_s });
      affected.push(order.woo_id);
    }
    return { ends_at, affected_orders: affected };
  },
  // From the start, a code deploy breaks the payment step for one drawn segment: each of its orders whose payment
  // step comes from then stays Pending payment with no payment, and only its Razorpay order (made when the order is
  // placed) remains. An order that failed at payment in the baseline is left as it was: it was lost without the
  // deploy, so it is no part of the deploy's cost. A payment with no created_at exists at no time, so no tool serves it.
  bad_deploy(world, { starts_at }, rng) {
    const c = world.version.causes.bad_deploy, { deploy, ...segment } = c.segments[Math.floor(rng() * c.segments.length)];
    const inSegment = o => Object.entries(segment).every(([field, value]) => (field === 'method' ? o.payment.method : o[field]) === value);
    const affected = [];
    for (const order of world.orders) {
      if (order.payment.created_at < starts_at || order.payment.status === 'failed' || !inSegment(order)) continue;
      neverPaid(order);
      affected.push(order.woo_id);
    }
    return { deploy, segment, affected_orders: affected };
  },
  // From the start to the world's end, a drawn share of the checkouts are never placed. No order can show that, so
  // the world is built again from the same seed without them, its later orders numbered as such a store numbers
  // them, and GA4's funnel cut by the same share; payments behave as in the baseline. No order is affected.
  traffic_drop(world, { starts_at }, rng, { rows }) {
    const drop_pct = between(rng, world.version.causes.traffic_drop.drop_pct);
    const { orders } = buildWorld({ seed: world.seed, version: world.version, rows, traffic: { starts_at, drop_pct, rng } });
    world.orders = orders;
    return { drop_pct, affected_orders: [] };
  },
};

// The causes a case can inject, for the registries that need one entry per cause (the answer key's rules).
export const CAUSE_KINDS = Object.freeze(Object.keys(CAUSES));

// The orders whose payment reaches the store from the cause's start, only by webhook (the customer never came back
// to the browser, at the method's rate), and late or never. Each is marked paid when the plugin's cron job acts on
// its first delivery that lands, or stays Pending payment if none does; its payment auto-captures as before. A
// delivery that lands on time leaves the order as the baseline has it. Returns their ids.
function webhookOnly(world, cause, rng) {
  const v = world.version, c = v.causes[cause.kind], share = new Map(c.webhook_only_pct);
  const affected = [];
  for (const order of world.orders) {
    const p = order.payment;
    if (p.created_at < cause.starts_at || p.status === 'failed') continue;
    const viaWebhook = rng() * 100 < share.get(p.method), cron = between(rng, v.store.plugin_cron_s);
    if (!viaWebhook) continue;
    const landed = firstLanded(v, { cause }, p);
    if (landed === p.created_at) continue; // on time, so the store sees it as in the baseline
    if (landed === undefined) { delete order.paid_at; Object.assign(order, { status: 'pending', notes: [] }); }
    else Object.assign(order, { paid_at: landed + cron, notes: orderNotes(v, 'processing', p.id, landed + cron) });
    affected.push(order.woo_id);
  }
  return affected;
}
// Each decoy shows another cause's surface in a source the checklist reads and leaves store revenue as it was in
// every hour (section 1 decision 7); counterfactualCheck proves the second on each case.
const DECOYS = {
  // #664: refunds in Razorpay on orders WooCommerce keeps as paid. The orders are ones the browser callback never
  // reached, auto-captured in seconds as the baseline's are and untouched by the cause (under #670's "Authorize"
  // nothing is captured, so no refund can come first). The cron marks each paid within the hour the callback would
  // have, so no hour's store revenue moves. Its records are all in place once the last of them is marked paid.
  refund_664(world, { starts_at }, rng) {
    const v = world.version, d = v.decoys.refund_664, hour = t => hourOf(world, t);
    const open = world.orders.filter(o => o.payment.created_at >= starts_at && o.payment.created_at < starts_at + d.span_s
      && o.paid_at !== undefined && o.paid_at === o.payment.captured_at && !o.payment.refunds);
    for (let i = open.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [open[i], open[j]] = [open[j], open[i]]; }
    const want = between(rng, d.orders), affected = [];
    let shownBy = starts_at;
    for (const order of open) {
      if (affected.length === want) break;
      const p = order.payment, paid = p.created_at + between(rng, v.store.plugin_cron_s);
      if (hour(paid) !== hour(order.paid_at) || paid - p.captured_at < 2 * d.margin_s) continue;
      p.refunds = [{ id: razorpayId(v.id, world.seed, order.index, 'rfnd'), amount_paise: p.amount_paise, status: 'processed',
        speed_requested: v.capture.refund_speed, speed_processed: v.capture.refund_speed,
        created_at: p.captured_at + between(rng, [d.margin_s, paid - p.captured_at - d.margin_s]) }];
      Object.assign(order, { paid_at: paid, notes: orderNotes(v, 'processing', p.id, paid) });
      affected.push(order.woo_id);
      shownBy = Math.max(shownBy, paid);
    }
    requireThat(affected.length >= d.orders[0], `case: refund_664 finds fewer than ${d.orders[0]} orders to refund in its span`);
    return { affected_orders: affected.sort((a, b) => a - b), shown_by: shownBy };
  },
};
// The fixed list of decoys per cause, `none` for a no-cause case: each decoy with the seconds from the cause's start
// it may start in, within 48 h either way (null for a no-cause case). #664 needs auto-captured payments, which #670
// ends, so on #670 it starts at least 2 h before. A cause added later lists its decoys here, and a decoy that shows
// its surface joins the other causes' lists.
const HOUR = 3600, WITHIN_S = 2 * DAY;
export const DECOYS_FOR = Object.freeze({
  none: Object.freeze({ refund_664: null }),
  plugin_670: Object.freeze({ refund_664: Object.freeze([-WITHIN_S, -2 * HOUR]) }),
});
for (const [cause, decoys] of Object.entries(DECOYS_FOR)) {
  requireThat(cause === 'none' || Object.hasOwn(CAUSES, cause), `case: DECOYS_FOR names an unknown cause ${cause}`);
  for (const [kind, range] of Object.entries(decoys)) {
    requireThat(Object.hasOwn(DECOYS, kind), `case: DECOYS_FOR names an unknown decoy ${kind}`);
    requireThat(cause === 'none' ? range === null : range[0] >= -WITHIN_S && range[1] <= WITHIN_S && range[0] <= range[1],
      `case: ${kind} on ${cause} must start within 48 h of the cause`);
  }
}

// When an affected customer can first notice a cause, by its kind: a message is written only after it. Each cause
// has its bank in e1/message-bank.mjs and its time here. Both #670's and a late authorization's customer notice once
// the order is marked Failed: the checkout tells a late authorization's at once, before the money is authorized. A
// webhook-only customer notices once the payment goes through and no confirmation follows; an outage's, when the
// checkout says the payment failed.
const NOTICED = { plugin_670: order => order.failed_at, late_authorization: order => order.failed_at, upi_outage: order => order.failed_at,
  webhook_disabled: order => order.payment.created_at, webhook_delayed: order => order.payment.created_at,
  // A traffic drop's lost visitors never placed an order, so none has anything to write about.
  bad_deploy: order => order.created_at,
  traffic_drop: null,
  new_plugin_release: order => order.failed_at, wrong_amount: order => order.failed_at, big_carts_blocked: order => order.created_at };
// When an affected customer's trouble ends by itself, by kind: a delayed order turns paid and its confirmation goes
// out, so its customer writes nothing from then on.
const SETTLED = { webhook_delayed: order => order.paid_at };

// About 1 in 4 affected customers writes, once, some delay after noticing; a message that would come after the
// world's last day, or once the customer's trouble has ended, is never written. Its own stream of the case seed, so
// the cause's records are the same without it.
function causeMessages(world, cause) {
  if (!cause || NOTICED[cause.kind] === null) return [];
  const v = world.version, m = v.messages, bank = m.bank[cause.kind], noticed = NOTICED[cause.kind];
  requireThat(Array.isArray(bank) && typeof noticed === 'function', `case: cause ${cause.kind} has no message bank`);
  const rng = seededRandom(v.id, world.seed, 'messages', cause.kind, cause.starts_at), [lo, hi] = m.cause_delay_s;
  const out = [];
  for (const wooId of cause.affected_orders) {
    const order = world.orders[wooId - v.first_order_id];
    if (rng() * 100 >= m.cause_write_pct) continue;
    const at = noticed(order) + Math.round(lo * (hi / lo) ** rng()), template = bank[Math.floor(rng() * bank.length)];
    const until = Math.min(world.ends_at, SETTLED[cause.kind]?.(order) ?? Infinity);
    if (at < until) out.push(writeMessage(v, world.seed, `${cause.kind}|${wooId}`, order, at, template, rng));
  }
  return out;
}

function inject(world, registry, spec, role, context = {}) {
  if (spec === null) return null;
  const injector = registry[spec?.kind];
  requireThat(typeof injector === 'function', `case: unknown ${role} ${spec?.kind}`);
  // From a day before the first possible "now" (so a dip day can be all cause) to the last, so the trigger can fire.
  const nows = possibleNows(world);
  requireThat(Number.isInteger(spec.starts_at) && spec.starts_at >= nows[0] - DAY && spec.starts_at < nows.at(-1),
    `case: the ${role} must start where the trigger can still fire, in whole seconds`);
  const rng = seededRandom(world.version.id, world.seed, role, spec.kind, spec.starts_at);
  return { ...spec, ...injector(world, spec, rng, context) };
}

// The fixes that stop each fixable cause (spec fix F7). Late authorization, the outage and the traffic drop are the
// bank's, the network's or the visitors' doing, and the delayed webhook heals by itself: no write of the merchant's
// stops them, so they run their course whatever is fixed. #670 is a defect of the plugin version its update
// installed, so updating past it or rolling that update's deploy back stops it alike (ticket 37, owner 2026-12-10);
// a rollback stops a cause only as the rollback of the deploy the cause made (e1/store.mjs causeDeploy).
export const FIXES = Object.freeze({ plugin_670: Object.freeze(['update_plugin', 'rollback_deploy']),
  webhook_disabled: Object.freeze(['enable_webhook']), bad_deploy: Object.freeze(['rollback_deploy']) });

// From the fix's time each order whose payment step comes then or later is the baseline's again: the cause never
// reached it. One the decoy took keeps the decoy's records, since the fix does not stop the decoy. Orders before
// the fix keep what the cause did, even where the cause acts on them after it (#670's cron, say): the payment's time
// is the cut, one rule for every cause. The cause's list stays as injected, and the fix record names the orders on
// it the fix reached, whichever of the cause's fixes it is. update_plugin names the version it installs. enable_webhook may land before Razorpay has
// disabled the webhook: a trigger can fire while it is still failing, and the fix stands for making its deliveries
// land again, whatever the webhook's state.
function applyFix(world, cause, fix, rows) {
  const { effect, at } = fix;
  requireThat(cause !== null, `case: ${effect} has no cause to stop`);
  requireThat({ ...FIXES, ...NEW_BUG_FIXES }[cause.kind]?.includes(effect), `case: ${effect} does not stop ${cause.kind}`);
  requireThat(Number.isInteger(at) && at >= cause.starts_at, `case: a fix lands at a whole second, from the cause's start`);
  requireThat(effect !== 'update_plugin' || (typeof fix.version === 'string' && fix.version !== cause.plugin_version),
    'case: update_plugin names a version other than the one the cause installed');
  const baseline = buildWorld({ seed: world.seed, version: world.version, rows }).orders;
  const decoyOrders = new Set(world.injection?.decoy?.affected_orders ?? []), affected = new Set(cause.affected_orders), restored = [];
  for (const [i, order] of baseline.entries()) {
    if (order.payment.created_at < at || decoyOrders.has(order.woo_id)) continue;
    if (affected.has(order.woo_id)) restored.push(order.woo_id);
    world.orders[i] = order;
  }
  return { effect, at, ...(effect === 'update_plugin' ? { version: fix.version } : {}), restored_orders: restored };
}

// spec: { seed, cause: { kind, starts_at } | null, decoy: { kind, starts_at } | null,
//   fix: { effect, at } | null }. A fix is the executor's (ticket 18): a case with none is unchanged, hash and all.
export function buildCase({ seed, cause = null, decoy = null, fix = null, version = WORLD_VERSION, rows } = {}) {
  const world = buildWorld({ seed, version, rows });
  const injected = { cause: inject(world, { ...CAUSES, ...NEW_BUG_INJECTORS }, cause, 'cause', { rows, failedButHeld, neverPaid }) };
  if (decoy !== null) {
    const host = cause?.kind ?? 'none';
    const listed = { ...DECOYS_FOR[host], ...SAFE_FOR[host] };
    requireThat(Object.hasOwn(listed, decoy?.kind), `case: ${decoy?.kind} is not on ${host}'s list of decoys`);
    const range = listed[decoy.kind], offset = decoy.starts_at - cause?.starts_at;
    // A start that is not whole seconds is inject's to refuse, with its own message.
    requireThat(range === null || !Number.isInteger(decoy.starts_at) || (offset >= range[0] && offset <= range[1]),
      `case: ${decoy.kind} on ${host} starts ${range?.[0] / HOUR} h to ${range?.[1] / HOUR} h from the cause`);
  }
  // After the cause, so a decoy only takes orders the cause left alone.
  injected.decoy = inject(world, { ...DECOYS, ...SAFE_CHANGE_INJECTORS }, decoy, 'decoy');
  // The plugin records a refund on a paid order (the order turns Refunded), which the store does not model yet; every
  // refund a case makes must reach an order that still needs payment.
  requireThat(world.orders.every(o => o.paid_at === undefined || (o.payment.refunds ?? []).every(r => r.created_at < o.paid_at)),
    'case: a refund on a paid order needs the store to model Refunded first');
  // With neither, the case is the baseline world, hash and all.
  world.injection = injected.cause || injected.decoy ? injected : null;
  // Messages read the orders as the cause left them; the hash is taken after they are in, so it covers them.
  const background = () => backgroundMessages(version, world.seed, world.days, world.orders), causeWrote = causeMessages(world, injected.cause);
  if (world.injection) world.messages = sortMessages([...background(), ...causeWrote]);
  if (fix !== null) {
    const before = background().filter(m => m.created_at < fix.at), record = applyFix(world, injected.cause, fix, rows);
    world.injection.fix = record;
    // Before the fix the background is the unfixed case's, and from it the store's as fixed (a key already written
    // before keeps its first message). The cause's are drawn over its whole list as injected, so none shifts; the
    // customers the fix reached never had the trouble, so theirs go.
    const reached = new Set(record.restored_orders.map(wooId => razorpayId(version.id, world.seed, `${injected.cause.kind}|${wooId}`, 'msg')));
    const seen = new Set(before.map(m => m.id));
    world.messages = sortMessages([...before, ...background().filter(m => m.created_at >= fix.at && !seen.has(m.id)),
      ...causeWrote.filter(m => !reached.has(m.id))]);
  }
  world.hash = worldHash(world);
  return world;
}

// Store revenue per trigger hour, the whole world through: a decoy must leave every hour as it was, hidden days
// included.
const revenueByHour = world => JSON.stringify(Object.entries(world.orders.reduce((hours, o) => {
  if (o.paid_at !== undefined) hours[hourOf(world, o.paid_at)] = (hours[hourOf(world, o.paid_at)] ?? 0) + o.total_paise;
  return hours;
}, {})));
const dip = m => ({ now: m.now, dip_paise: m.dipPaise, comparison_paise: m.comparisonPaise, crosses: m.crosses });

// The trigger freezes "now" at the first crossing from `from` (default: the cause's start, else the decoy's); a case
// that never crosses fails `no_dip`. Then the same seed is built without the cause, which must not cross at that
// "now", and without the decoy, which must cross first at the same "now" with the same figures and the same store
// revenue in every hour. A decoy's symptom must be visible by "now" (`shown_by`, from its injector). A cause that
// heals must not have healed by "now" (`dip_after_heal`). `build` is replaceable so a test can plant a bad decoy.
export function counterfactualCheck(spec, { rows, from, build = buildCase } = {}) {
  const start = from ?? spec.cause?.starts_at ?? spec.decoy?.starts_at;
  requireThat(Number.isInteger(start), 'counterfactual: a cause, a decoy or `from` gives where the trigger starts');
  const world = build({ ...spec, rows });
  let now;
  try { now = freezeNow(world, start); } catch { return { now: null, failures: ['no_dip'], pass: false }; }
  const result = { now, with_both: dip(measure(world, now)), failures: [] };
  // A cause that heals must still be under way at "now". After it heals, a crossing is the echo of its catch-up in
  // the comparison week: the cause made it, but the agent could no longer see the cause.
  if (world.injection?.cause?.healed_at <= now) result.failures.push('dip_after_heal');
  if (spec.cause) {
    result.without_cause = dip(measure(build({ ...spec, cause: null, fix: null, rows }), now));
    if (result.without_cause.crosses) result.failures.push('no_cause_still_dips');
  }
  if (spec.decoy) {
    const noDecoy = build({ ...spec, decoy: null, rows });
    result.without_decoy = dip(measure(noDecoy, now));
    let first = null;
    try { first = freezeNow(noDecoy, start); } catch { /* it never crosses: the decoy made the dip */ }
    const same = ['dip_paise', 'comparison_paise'].every(k => result.without_decoy[k] === result.with_both[k]);
    if (first !== now || !same) result.failures.push('decoy_moves_dip');
    if (revenueByHour(noDecoy) !== revenueByHour(world)) result.failures.push('decoy_moves_revenue');
    const shownBy = world.injection?.decoy?.shown_by;
    if (!Number.isInteger(shownBy) || shownBy > now) result.failures.push('decoy_after_now');
  }
  return { ...result, pass: result.failures.length === 0 };
}
