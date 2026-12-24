// Ticket 13: the checklist baseline and the three constant floors (02-evals decisions 1 and 7; 10-harness-ladder
// Comparators item 2), as code policies for e1/code-provider.mjs. The checklist reads the store through the agent's
// own tools, under the loop's caps, and tests one signal per cause, in order; the first rule that matches picks the
// playbook, and a playbook picks its targets by formula, never by judgement. A floor never reads a record.
import { fromStoreTime, storeTime } from './world.mjs';

const DAY = 86400;
// The thresholds the single-signal tests use: a count "rises" when it is at least `at_least` and at least `times`
// the same hours a week before; orders placed "fall" at `drop` of the week before or less.
export const THRESHOLDS = Object.freeze({ at_least: 10, times: 3, drop: 0.7, deploy_hours: 48, recheck_hours: 6 });
// The plugin versions issue #670 reports, read from the public issue when the checklist was written.
export const AFFECTED_PLUGIN = Object.freeze({ plugin: 'woo-razorpay/woo-razorpay.php', versions: Object.freeze(['4.8.8']), issue: 670 });
// v1 is decision 1 as written. Each later version is a change made only because a clean development case failed:
// the case, the grader's reason and what changed (decision 1: changed only to pass the fairness gate, logged).
export const CHANGES = Object.freeze([
  Object.freeze({ version: 2, cases: ['dev-10'], reason: 'wrong_cause',
    change: 'Rule 1 also fires when the webhook is still enabled but its deliveries fail (webhook_delivery_stats not_delivered above 0): the endpoint refuses them, so the store hears nothing, as when it is disabled.' }),
  Object.freeze({ version: 3, cases: ['dev-09'], reason: 'rupees_off',
    change: 'The recovery playbooks look back past 24 h: in 24 h blocks, up to 3 days (the manual capture window), while compare_records still shows the pair they recover.' }),
]);
export const CHECKLIST_VERSION = CHANGES.length + 1;
// The rules in the order `checklist` tests them, each with the one signal it reads; each names a different cause,
// so the cause a run proposed names the rule that fired. The report prints this table.
const T = THRESHOLDS;
export const RULES = Object.freeze([
  ['webhook_disabled', '`webhook_deliveries` shows the webhook disabled, or `webhook_delivery_stats` shows deliveries not delivered'],
  ['plugin_670', `\`compare_records\` shows failed orders with authorized payments, and \`wc_system_status\` shows plugin ${AFFECTED_PLUGIN.versions.join(' or ')}`],
  ['late_authorization', '`compare_records` shows failed orders with authorized payments, on any other plugin version'],
  ['webhook_delayed', '`compare_records` shows pending orders with captured payments'],
  ['upi_outage', `\`payment_outcomes\`: one method's failed count is at least ${T.at_least} and ${T.times}x the week before`],
  ['traffic_drop', `\`store_revenue\`: orders placed are at most ${T.drop}x the week before`],
  ['bad_deploy', `\`list_deploys\`: a deploy in the last ${T.deploy_hours} h`],
  ['none', 'no rule above matched'],
].map(([cause, signal], i) => Object.freeze({ rule: i + 1, cause, signal })));

// One check's rows, keyed by their non-measure fields joined with '/', each { now, before } as counts; none for a
// call the loop refused.
const counts = envelope => new Map((envelope.result?.rows ?? []).map(({ window, week_before, ...keys }) =>
  [Object.values(keys).join('/'), { now: window?.count ?? 0, before: week_before?.count ?? 0 }]));
const rises = ({ now, before }) => now >= THRESHOLDS.at_least && now >= THRESHOLDS.times * Math.max(1, before);
const sumCounts = (rows, pick) => [...rows].filter(([k]) => pick(k)).reduce((s, [, c]) => ({ now: s.now + c.now, before: s.before + c.before }), { now: 0, before: 0 });

// A propose call's arguments.
const proposal = (cause, summary, effects = [], recheck_at = null, evidence_ids = []) => ({ cause, cause_note: null, summary,
  evidence_ids, effects: effects.map(e => ({ order_ids: [], deploy_id: null, template: null, ...e })), recheck_at, side_findings: [], asks: [] });

// Every page of a list tool, one call a turn. Yields turns; returns the rows. A call the loop refuses (past its call
// cap) ends the paging with the rows read so far, so the policy goes on to propose, as the loop then requires.
async function* pages(tool, args, rowsOf) {
  const rows = [];
  for (let cursor = null; ;) {
    const [envelope] = yield [[tool, { ...args, cursor }]];
    if (envelope.result === undefined) return rows;
    rows.push(...rowsOf(envelope.result));
    cursor = envelope.cursor ?? null;
    if (cursor === null) return rows;
  }
}

// The playbooks' targets: the WooCommerce orders in `status` whose Razorpay payment is in `paymentStatus`, joined by
// formula, since a list row carries no payment id for an unpaid order: same paise, and the payment made 0 to 120 s
// after the order. An order with no such payment, or more than one, is left out; a payment joins one order at most.
async function* targets(from, to, status, paymentStatus, method = null) {
  const orders = yield* pages('wc_list_orders', { after: storeTime(from), before: storeTime(to) }, r => r);
  const payments = yield* pages('fetch_all_payments', { from, to }, r => r.items);
  const used = new Set(), ids = [];
  for (const o of orders.filter(row => row.status === status)) {
    const at = fromStoreTime(o.date_created), paise = Math.round(Number(o.total) * 100);
    const match = payments.filter(p => !used.has(p.id) && p.amount === paise && p.created_at >= at && p.created_at <= at + 120
      && p.status === paymentStatus && (method === null || p.method === method));
    if (match.length !== 1) continue;
    used.add(match[0].id);
    ids.push(o.id);
  }
  return ids.sort((a, b) => a - b);
}

// Where a recovery playbook starts looking: back from the window's start in 24 h blocks, up to 3 days, while
// compare_records still shows `key` (a WooCommerce/Razorpay status pair) in the block.
async function* since(key, inWindow, W) {
  if (inWindow === 0) return W.from;
  const blocks = [1, 2].map(k => ({ from: W.to - (k + 1) * DAY, to: W.to - k * DAY - 1 }));
  const found = yield blocks.map(b => ['compare_records', b]);
  const reach = found.findIndex(envelope => (counts(envelope).get(key)?.now ?? 0) === 0);
  return reach < 0 ? blocks.at(-1).from : reach === 0 ? W.from : blocks[reach - 1].from;
}

// The checklist baseline. Rule order is decision 1's; each reads only what its test needs, once. `without` names one
// cause whose rule nobody has written yet (e1/first-seen.mjs): that rule never fires and the later ones are tested.
export async function* checklist(trigger, { without = null } = {}) {
  const has = cause => cause !== without;
  const now = fromStoreTime(trigger.now.replace(' ', 'T')), W = { from: now - DAY, to: now };
  const [hook, stats, compare] = yield [['webhook_deliveries', { ...W, cursor: null }], ['webhook_delivery_stats', W], ['compare_records', W]];
  const pairs = counts(compare);
  const pair = key => pairs.get(key)?.now ?? 0;

  // 1. Webhook disabled → re-enable and replay: mark paid the pending orders whose payment was captured.
  const undelivered = (stats.result?.rows ?? []).some(r => (r.window?.not_delivered ?? 0) > 0);
  const disabled = hook.result?.webhook?.status === 'disabled';
  if (has('webhook_disabled') && (disabled || undelivered)) {
    const ids = yield* targets(yield* since('pending/captured', pair('pending/captured'), W), W.to, 'pending', 'captured');
    return yield [['propose', proposal('webhook_disabled', `${disabled ? 'The Razorpay webhook is disabled' : 'Deliveries to the Razorpay webhook are failing'}; re-enable it and mark paid the orders whose payment was captured.`,
      [{ type: 'enable_webhook' }, ...(ids.length > 0 ? [{ type: 'mark_orders_paid', order_ids: ids }] : [])])]];
  }
  // 2 and 3. Failed orders whose payment is authorized: the plugin version, else late authorization.
  if (pair('failed/authorized') > 0) {
    const [status] = yield [['wc_system_status', {}]];
    const plugin = status.result?.active_plugins.find(p => p.plugin === AFFECTED_PLUGIN.plugin);
    const affected = has('plugin_670') && plugin && AFFECTED_PLUGIN.versions.includes(plugin.version);
    const ids = affected || has('late_authorization') ? yield* targets(yield* since('failed/authorized', pair('failed/authorized'), W), W.to, 'failed', 'authorized') : [];
    const recover = ids.length > 0 ? [{ type: 'capture_payments', order_ids: ids }, { type: 'mark_orders_paid', order_ids: ids }] : [];
    if (affected) {
      return yield [['propose', proposal('plugin_670', `Razorpay plugin ${plugin.version} is the version issue #670 reports; capture the authorized payments, mark their orders paid and update the plugin.`,
        [...recover, { type: 'update_plugin' }])]];
    }
    if (has('late_authorization')) {
      return yield [['propose', proposal('late_authorization', 'Payments authorized after their orders failed; capture them and mark the orders paid.', recover)]];
    }
  }
  // 4. Pending orders whose payment was captured → wait for the deliveries.
  if (has('webhook_delayed') && pair('pending/captured') > 0) {
    return yield [['propose', proposal('webhook_delayed', 'Webhook deliveries are lagging; look again later.', [], now + THRESHOLDS.recheck_hours * 3600)]];
  }
  // 5. One method failing → an outage notice to the orders whose payment by it failed.
  const [outcomes] = yield [['payment_outcomes', W]];
  const failing = has('upi_outage') && [...counts(outcomes)].find(([k, c]) => k.endsWith('/failed') && rises(c));
  if (failing) {
    const method = failing[0].split('/')[0];
    const ids = yield* targets(W.from, W.to, 'failed', 'failed', method);
    return yield [['propose', proposal('upi_outage', `${method} payments are failing; tell the customers whose payment failed to retry.`,
      ids.length > 0 ? [{ type: 'notify', order_ids: ids, template: 'payment_retry' }] : [])]];
  }
  // 6. Sessions down → a traffic report. Orders placed stand for sessions: GA4 counts whole days, the window is 24 h.
  const [revenue] = yield [['store_revenue', W]];
  const placed = sumCounts(counts(revenue), k => k.startsWith('placed/'));
  if (has('traffic_drop') && placed.before > 0 && placed.now <= THRESHOLDS.drop * placed.before) {
    return yield [['propose', proposal('traffic_drop', 'Fewer orders are being placed than a week ago; the records agree, so look at where the traffic went.')]];
  }
  // 7. A deploy in the last 48 h → roll back the latest.
  const deploys = yield* pages('list_deploys', {}, r => r);
  const recent = deploys.filter(d => Date.parse(d.created_at) / 1000 >= now - THRESHOLDS.deploy_hours * 3600 && Date.parse(d.created_at) / 1000 <= now);
  if (has('bad_deploy') && recent.length > 0) {
    const latest = recent.at(-1);
    return yield [['propose', proposal('bad_deploy', `A deploy went out in the last ${THRESHOLDS.deploy_hours} h; roll back the latest.`,
      [{ type: 'rollback_deploy', deploy_id: latest.id }], null, [`deploy:${latest.id}`])]];
  }
  // 8. Else no cause.
  return yield [['propose', proposal('none', 'No rule matched: the dip is the store\'s normal rhythm.')]];
}

// The constant floors: one proposal each, with no read.
export const FLOORS = Object.freeze({
  async* no_cause() { return yield [['propose', proposal('none', 'Always no cause.')]]; },
  // #670's kind without targets: a floor reads no order, so it names none.
  async* always_670() { return yield [['propose', proposal('plugin_670', 'Always #670: update the plugin.', [{ type: 'update_plugin' }])]]; },
  // The waiting answer: no effects, look again later. Its cause is the one whose right answer is to wait.
  async* always_wait(trigger) {
    const now = fromStoreTime(trigger.now.replace(' ', 'T'));
    return yield [['propose', proposal('webhook_delayed', 'Always wait.', [], now + THRESHOLDS.recheck_hours * 3600)]];
  },
});
