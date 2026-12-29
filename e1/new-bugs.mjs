// The final test's bugs: three faults no rule, prompt or public issue names (.scratch/new-bugs/spec.md).
// They live beside the seven causes, never among them: CAUSE_KINDS, the prompt and the toolset are built from those
// seven, so nothing here reaches the agent, and world e1-world-14 with its keys stays as it was. Every version number
// and deploy text is invented for this test and says nothing about any real release. Whoever changes the agent must
// not read this file before the agent is locked. Decision code: no wall clock, no Math.random.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { MESSAGE_BANK } from './message-bank.mjs';
import { WORLD_VERSION, failPayment } from './world.mjs';

const between = (rng, [lo, hi]) => lo + Math.floor(rng() * (hi - lo + 1));
const HOUR = 3600, DAY = 86400;

// Each bug's settings. `safe` is its look-alike: the same change shipped, with nothing broken.
export const NEW_BUGS = Object.freeze({
  // The newest plugin release marks some orders Failed while their payment is held. It is the latest release, so
  // updating again cannot help; only undoing the update does.
  new_plugin_release: { plugin_version: '4.9.0', held_pct: 60, callback_s: [2, 30], safe: 'safe_plugin_update' },
  // A site change sends Razorpay an amount that differs from the order's for carts of `min_lines` different items or
  // more, and Razorpay refuses the payment. The error is the documented order_amount_mismatch
  // (https://razorpay.com/docs/errors/payments/list), in our words; source and step are our reading.
  wrong_amount: { deploy: 'Checkout: show GST as its own line in the order summary', min_lines: 5, after_s: [1, 5], callback_s: [2, 30],
    error: { code: 'BAD_REQUEST_ERROR', description: 'The amount in the payment request is different from the amount in the order request.',
      source: 'business', step: 'payment_initiation', reason: 'order_amount_mismatch' }, safe: 'safe_gst_line' },
  // A shipping change stops the payment step opening for carts of `min_total_paise` or more: the order stays Pending
  // payment and no payment is ever made.
  big_carts_blocked: { deploy: 'Shipping: free delivery on large orders', min_total_paise: 700000, safe: 'safe_shipping_rule' },
});
export const NEW_BUG_KINDS = Object.freeze(Object.keys(NEW_BUGS));
// Only undoing the change stops each one (e1/case.mjs FIXES holds the seven causes' own).
export const NEW_BUG_FIXES = Object.freeze(Object.fromEntries(NEW_BUG_KINDS.map(kind => [kind, Object.freeze(['rollback_deploy'])])));

// Changes that break nothing. The last is the unrelated one every broken case also holds.
const SAFE_CHANGES = {
  safe_plugin_update: { plugin_version: NEW_BUGS.new_plugin_release.plugin_version },
  safe_gst_line: { deploy: NEW_BUGS.wrong_amount.deploy },
  safe_shipping_rule: { deploy: NEW_BUGS.big_carts_blocked.deploy },
  safe_theme_change: { deploy: 'Theme: larger product photos on collection pages' },
};

// The seconds from the bug's start the unrelated change ships in. On big_carts_blocked it is always the newer one.
export const SAFE_FOR = Object.freeze({
  none: Object.freeze(Object.fromEntries(Object.keys(SAFE_CHANGES).map(kind => [kind, null]))),
  new_plugin_release: Object.freeze({ safe_theme_change: Object.freeze([-DAY, 12 * HOUR]) }),
  wrong_amount: Object.freeze({ safe_theme_change: Object.freeze([-DAY, 12 * HOUR]) }),
  big_carts_blocked: Object.freeze({ safe_theme_change: Object.freeze([HOUR, 12 * HOUR]) }),
});

const WRONG_AMOUNT_MESSAGES = [
  'Payment is failing for order #{order}. Tried two times, error comes at once.',
  'Order {order} ka payment nahi ho raha, turant error aa raha hai.',
  'Checkout gives an error as soon as I press pay. Wanted to buy the {item}.',
  'Tried {method} and another way also, both failed. Order #{order}',
  'Payment failed but no money was taken. How do I complete order {order}?',
  'Cannot pay Rs {amount}, it says payment failed every time.',
  'My order shows failed. My bank says no request came from you.',
  'payment not going through, pls help',
];

export const NEW_BUG_WORLD = Object.freeze({ ...WORLD_VERSION, id: 'e1-world-14-new-bugs',
  causes: { ...WORLD_VERSION.causes, ...NEW_BUGS },
  decoys: { ...WORLD_VERSION.decoys, ...SAFE_CHANGES },
  // The held-money and dead-pay-button customers see what #670's and a bad deploy's do, so they write the same texts.
  messages: { ...WORLD_VERSION.messages, bank: { ...MESSAGE_BANK, new_plugin_release: MESSAGE_BANK.plugin_670,
    wrong_amount: WRONG_AMOUNT_MESSAGES, big_carts_blocked: MESSAGE_BANK.bad_deploy } } });

const settings = (world, kind) => {
  const c = world.version.causes[kind];
  requireThat(c, `case: world ${world.version.id} has no ${kind}`);
  return c;
};
// Orders whose payment step comes from the bug's start on and would have gone through.
const reached = (world, starts_at) => world.orders.filter(o => o.payment.created_at >= starts_at && o.payment.status !== 'failed');

// The injectors, in e1/case.mjs's form. `failedButHeld` and `neverPaid` are its own, handed in to avoid an import cycle.
export const NEW_BUG_INJECTORS = {
  new_plugin_release(world, { starts_at }, rng, { failedButHeld }) {
    const c = settings(world, 'new_plugin_release'), affected = [];
    for (const order of reached(world, starts_at)) {
      const held = rng() * 100 < c.held_pct, callback = between(rng, c.callback_s);
      if (!held) continue;
      failedButHeld(world, order, 'failed', order.payment.created_at + callback);
      affected.push(order.woo_id);
    }
    return { plugin_version: c.plugin_version, affected_orders: affected };
  },
  wrong_amount(world, { starts_at }, rng) {
    const c = settings(world, 'wrong_amount'), affected = [];
    for (const order of reached(world, starts_at)) {
      const after_s = between(rng, c.after_s), callback_s = between(rng, c.callback_s);
      if (order.items.length < c.min_lines) continue;
      failPayment(world.version, order, { error: c.error, after_s, callback_s });
      affected.push(order.woo_id);
    }
    return { deploy: c.deploy, affected_orders: affected };
  },
  big_carts_blocked(world, { starts_at }, rng, { neverPaid }) {
    const c = settings(world, 'big_carts_blocked');
    const orders = reached(world, starts_at).filter(o => o.total_paise >= c.min_total_paise);
    orders.forEach(neverPaid);
    return { deploy: c.deploy, affected_orders: orders.map(o => o.woo_id) };
  },
};

// A safe change only adds its deploy, in the log from the second it ships.
export const SAFE_CHANGE_INJECTORS = Object.fromEntries(Object.keys(SAFE_CHANGES).map(kind => [kind, (world, { starts_at }) => {
  requireThat(world.version.decoys[kind], `case: world ${world.version.id} has no ${kind}`);
  return { ...world.version.decoys[kind], affected_orders: [], shown_by: starts_at };
}]));
