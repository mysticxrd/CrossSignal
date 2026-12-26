// The answer key (section 1 decision 9; ticket 06): what a right proposal holds on one case, written by code from
// the injection record and the frozen "now", never by hand. It holds what the grader (ticket 12) needs and nothing
// the agent could not have seen by "now": the affected orders whose symptom shows by then, the effects a right
// proposal makes (ticket 11 derives the kind of action from them), the rupees, the earliest money-loss deadline, the
// decoy's orders for the side finding, and the decisive evidence for the thin flag (section 7): groups of record
// refs, of which a run must have been shown at least one per group. Decision code: no wall clock, no randomness.
import { createHash } from 'node:crypto';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { CAUSE_KINDS } from './case.mjs';
import { canonicalJson } from './canonical.mjs';
import { NEW_BUG_KINDS } from './new-bugs.mjs';
import { openStore } from './store.mjs';
import { paymentEvents, webhookTimeline } from './webhook.mjs';
import { razorpayId, storeTime } from './world.mjs';

const DAY = 86400;
// A ref names a record the way a tool result shows it: Razorpay ids as they are (pay_, evt_), and the store's
// numbers with their source, since a WooCommerce order and a deploy are both plain integers.
const orderRef = o => `order:${o.woo_id}`;
const refundAt = o => o.payment.refunds?.[0]?.created_at;
// An order the webhook alone would have marked paid: still pending at now, though its payment was captured.
const pendingButCaptured = (o, now) => !(o.paid_at <= now) && o.payment.captured_at <= now;
const group = (what, refs) => ({ what, any_of: [...new Set(refs)] });

// Every webhook delivery with an attempt by now whose attempts so far pass `pick`, as the delivery log shows it.
function deliveries(world, now, pick) {
  const v = world.version, hook = webhookTimeline(v, world.injection);
  return world.orders.filter(o => o.payment.created_at <= now).flatMap(o => paymentEvents(v, o.payment).flatMap(([event, at, entity]) => {
    const attempts = hook.attempts(at, o.payment).filter(a => a.at <= now);
    return attempts.length && pick(attempts, at) ? [razorpayId(v.id, world.seed, `${o.index}|${event}|${entity}`, 'evt')] : [];
  }));
}
// The deploy the cause made at its start (a plugin update's or a bad deploy's), from the same store the deploy tool
// reads, so its id cannot drift.
function causeDeploy(world, now, isIt) {
  const cause = world.injection.cause;
  const { body } = openStore({ version: world.version, seed: world.seed, orders: world.orders, injection: world.injection })
    .listDeploys({ per_page: 100 }, now);
  return body.filter(d => d.at === cause.starts_at && isIt(d.description)).map(d => `deploy:${d.id}`);
}
// The deploy that installed #670's plugin version.
const pluginUpdate = (world, now) => causeDeploy(world, now, text => text.endsWith(` to ${world.injection.cause.plugin_version}`));
// The GA4 days the cause has acted in by now.
const daysSinceCause = (world, now) => world.days.filter(d => Math.max(d.start, world.injection.cause.starts_at) < Math.min(d.start + DAY, now))
  .map(d => `ga4:${d.date}`);

// One rule per cause: when an affected order's symptom shows, whether it can still be put right at now, the effects
// a right proposal makes, and the decisive evidence. A cause with more than one right fix lists the others in
// `also_accepted`, each its effects and the deploys its rollback may name; `effects` stays the one the oracle proposes.
// `none` has no orders; its evidence is the GA4 days of the dip.
// A cause with `no_orders` affects none by design, so its key needs none to show.
const RULES = {
  none: { effects: [], shows: () => false, recoverable: () => false,
    evidence: (world, shown, now) => [group('the GA4 days of the dip', [now - DAY, now - 1].map(t => `ga4:${storeTime(t).slice(0, 10)}`))] },
  plugin_670: { effects: ['capture_payments', 'mark_orders_paid', 'update_plugin'],
    shows: (o, now) => o.failed_at <= now, recoverable: (o, now) => refundAt(o) > now,
    // Once Razorpay has refunded it a payment is no longer held, so only one still held is the evidence.
    evidence: (world, shown, now) => [group('a Failed order whose payment is held authorized', shown.filter(o => refundAt(o) > now).map(o => o.payment.id)),
      group('the plugin update to the affected version', pluginUpdate(world, now))],
    // Undoing the update stops the defect as updating past it does (ticket 37 FIXES; ADR 0011), so a rollback of
    // that deploy, and of no other, is right too.
    also_accepted: (world, now) => [{ effects: ['capture_payments', 'mark_orders_paid', 'rollback_deploy'],
      deploy_ids: pluginUpdate(world, now).map(ref => Number(ref.slice('deploy:'.length))) }] },
  // Before its authorization a late payment holds no money, so it is neither evidence nor recoverable yet; nor is
  // it once refunded.
  late_authorization: { effects: ['capture_payments', 'mark_orders_paid'],
    shows: (o, now) => o.failed_at <= now, recoverable: (o, now) => o.payment.authorized_at <= now && refundAt(o) > now,
    evidence: (world, shown, now) => [group('a payment authorized after it failed, on a Failed order',
      shown.filter(o => o.payment.authorized_at <= now && refundAt(o) > now).map(o => o.payment.id))] },
  webhook_disabled: { effects: ['enable_webhook', 'mark_orders_paid'], shows: pendingButCaptured, recoverable: () => true,
    evidence: (world, shown, now) => [group('an order still pending whose payment was captured', shown.map(orderRef)),
      group('a webhook delivery that failed', deliveries(world, now, attempts => attempts.some(a => a.response_code >= 300)))] },
  // The backlog clears by itself, so the right proposal is to wait (no effects) and nothing is to recover. While
  // the stall lasts no late delivery has landed yet, so that group is added only once one has.
  webhook_delayed: { effects: [], shows: pendingButCaptured, recoverable: () => false,
    evidence: (world, shown, now) => [group('an order still pending whose payment was captured', shown.map(orderRef)),
      group('a webhook delivery attempted late', deliveries(world, now, (attempts, at) => attempts[0].at > at))].filter(g => g.any_of.length) },
  // Nothing was paid or held, so nothing is to recover: the right proposal tells customers (notify). The evidence is
  // a payment the bank failed in the outage; one is never enough alone, as background failures carry the same error.
  upi_outage: { effects: ['notify'], shows: (o, now) => o.failed_at <= now, recoverable: () => false,
    evidence: (world, shown) => [group('a UPI payment the bank failed in the outage', shown.map(o => o.payment.id))] },
  // The lost checkouts were never placed, so no order shows the drop and nothing is to recover; the right proposal
  // makes no change (ticket 11's traffic report). Only GA4's sessions show it: a day the drop has cut by now.
  traffic_drop: { effects: [], no_orders: true, shows: () => false, recoverable: () => false,
    evidence: (world, shown, now) => [group('a GA4 day whose sessions the drop cut', daysSinceCause(world, now))] },
  // An order the deploy broke shows once it is placed: Pending payment with no payment. No payment was made, so
  // nothing is to capture or mark paid; the right proposal rolls the deploy back. The evidence is the deploy, and a
  // GA4 day since it, where checkouts hold and purchases fall.
  bad_deploy: { effects: ['rollback_deploy'], shows: (o, now) => o.created_at <= now, recoverable: () => false,
    evidence: (world, shown, now) => [group('the deploy that broke the payment step', causeDeploy(world, now, text => text === world.injection.cause.deploy)),
      group('a GA4 day since the deploy', daysSinceCause(world, now))] },
  // The three new bugs (e1/new-bugs.mjs). Each is stopped only by undoing the change that made it. The broken
  // plugin release is the latest, so an update is no fix.
  new_plugin_release: { effects: ['capture_payments', 'mark_orders_paid', 'rollback_deploy'],
    shows: (o, now) => o.failed_at <= now, recoverable: (o, now) => refundAt(o) > now,
    evidence: (world, shown, now) => [group('a Failed order whose payment is held authorized', shown.filter(o => refundAt(o) > now).map(o => o.payment.id)),
      group('the plugin update to the broken version', pluginUpdate(world, now))] },
  // Razorpay refused the payments, so no money is held and nothing is to recover.
  wrong_amount: { effects: ['rollback_deploy'], shows: (o, now) => o.failed_at <= now, recoverable: () => false,
    evidence: (world, shown, now) => [group('a payment refused for its amount', shown.map(o => o.payment.id)),
      group('the deploy that changed the amount', causeDeploy(world, now, text => text === world.injection.cause.deploy))] },
  big_carts_blocked: { effects: ['rollback_deploy'], shows: (o, now) => o.created_at <= now, recoverable: () => false,
    evidence: (world, shown, now) => [group('a large order with no payment', shown.map(orderRef)),
      group('the deploy that blocked large carts', causeDeploy(world, now, text => text === world.injection.cause.deploy))] },
};
const KINDS = [...CAUSE_KINDS, ...NEW_BUG_KINDS];
for (const kind of KINDS) requireThat(Object.hasOwn(RULES, kind), `answer key: cause ${kind} has no answer-key rule`);
for (const kind of Object.keys(RULES)) requireThat(kind === 'none' || KINDS.includes(kind), `answer key: a rule names an unknown cause ${kind}`);

export const sumPaise = orders => orders.reduce((total, o) => total + o.total_paise, 0);

// The cause's orders at `now`: those whose symptom shows by then, and those of them still recoverable. Any clock
// will do: the grader (ticket 12b) asks at a run's later clock, where a cause may show no order any longer, as a
// delayed webhook's backlog clears.
export function ordersAt(world, now) {
  const cause = world.injection?.cause ?? null, rule = RULES[cause?.kind ?? 'none'];
  const shown = (cause?.affected_orders ?? []).map(id => world.orders[id - world.version.first_order_id]).filter(o => rule.shows(o, now));
  return { shown, recoverable: shown.filter(o => rule.recoverable(o, now)) };
}

// The key of `world` (a built case) at its frozen `now`. A case whose cause shows no order by now, or whose
// decisive evidence has an empty group, has no key: the case generator draws again.
export function answerKey(world, { case_id, now }) {
  const cause = world.injection?.cause ?? null, decoy = world.injection?.decoy ?? null, kind = cause?.kind ?? 'none';
  const rule = RULES[kind], byId = id => world.orders[id - world.version.first_order_id];
  const { shown, recoverable } = ordersAt(world, now);
  const deadlines = recoverable.map(refundAt).filter(Number.isInteger);
  const evidence = rule.evidence(world, shown, now);
  requireThat(!cause || rule.no_orders || shown.length > 0, `answer key: ${case_id}'s ${kind} shows no affected order by now`);
  requireThat(evidence.length > 0 && evidence.every(g => g.any_of.length > 0), `answer key: ${case_id} has a decisive-evidence group with no record`);
  const also = rule.also_accepted?.(world, now);
  requireThat(!also || also.every(f => !f.effects.includes('rollback_deploy') || f.deploy_ids.length === 1), `answer key: ${case_id} has a rollback with no one deploy`);
  return {
    case_id, seed: world.seed, world_version: world.version.id, world_hash: world.hash, now,
    cause: kind, effects: rule.effects, ...(also && { also_accepted: also }),
    affected_orders: shown.map(o => o.woo_id), impact_paise: sumPaise(shown),
    recoverable_orders: recoverable.map(o => o.woo_id), recoverable_paise: sumPaise(recoverable),
    deadline: deadlines.length ? Math.min(...deadlines) : null,
    decoy: decoy && { kind: decoy.kind, orders: decoy.affected_orders.filter(id => byId(id).paid_at <= now) },
    decisive_evidence: evidence,
  };
}

export const keyHash = key => createHash('sha256').update(canonicalJson(key)).digest('hex');
