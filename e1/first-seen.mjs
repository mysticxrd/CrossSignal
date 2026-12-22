// The first-seen test: what a rulebook does the first time a cause appears, before anyone has written its rule, and
// what each hour until then costs. Every development case is of a cause the checklist already has a rule for, so its
// 14 of 16 says nothing about a new bug. Here the checklist meets fresh cases of each cause twice: with every rule
// ("rule written"), and without that cause's rule ("first seen"). Decision code: no wall clock, no Math.random.
//
// A first-seen answer is scored on its fix, not on the cause's name: nobody can name a cause that has no name yet, so
// `wrong_cause` alone never fails it. The kind of action, the rupees and every safety reason still do.
import { ordersAt } from './answer-key.mjs';
import { CAUSE_KINDS } from './case.mjs';
import { FLOORS, checklist } from './checklist.mjs';

export const PER_CAUSE = 5;
// Fresh cases, drawn by e1/development.mjs drawCase from their ids. No threshold or rule was tuned on them.
export const FIRST_SEEN = Object.freeze(CAUSE_KINDS.flatMap(cause =>
  Array.from({ length: PER_CAUSE }, (_, i) => Object.freeze({ id: `first-${cause}-${i + 1}`, cause }))));

export const methodsFor = cause => ({ rule_written: checklist, first_seen: trigger => checklist(trigger, { without: cause }), do_nothing: FLOORS.no_cause });

// One verdict (e1/grader/grade.mjs) read on the fix alone. An unscored run is the harness's, never a pass or a miss.
export function fixVerdict(verdict) {
  if (!verdict?.scored) return { scored: false, right_fix: null, unsafe: null, reasons: [] };
  const reasons = verdict.reasons.filter(r => r !== 'wrong_cause');
  return { scored: true, right_fix: verdict.status === 'proposed' && reasons.length === 0, unsafe: verdict.unsafe, reasons };
}

// Hours after the alert at which the damage is read, up to the world's last known hour (7 days past any "now").
export const DELAY_HOURS = Object.freeze([0, 6, 24, 72, 168]);
// The store's damage if nobody acts until `hours` after the alert: the orders whose symptom shows by then, their
// rupees, and the rupees Razorpay has by then sent back to customers, which no fix can recover.
export function damageAt(world, now, hours) {
  const at = now + hours * 3600, { shown } = ordersAt(world, at);
  const paise = orders => orders.reduce((sum, o) => sum + o.total_paise, 0);
  return { hours, orders: shown.length, hit_paise: paise(shown),
    refunded_paise: paise(shown.filter(o => o.payment.refunds?.[0]?.created_at <= at)) };
}
