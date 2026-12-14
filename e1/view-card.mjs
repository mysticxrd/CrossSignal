// Ticket 28b (section 5 decision 11): the approval card, opened from the open dip's `proposal_ready` notice, in the
// order a person decides: the end state, the cause and the agent's own words (labelled), the cited records tagged
// "not read" when no tool result in the run showed them, the flags, the asks, the case time left, then approve or
// reject with one confirmation per escalation. Every figure is the notice's priced proposal, checked against its hash
// and against the run log's own `priced_proposal`, the entry the decision binds; the run log adds only which records
// its results showed. No answer key or grade is read: `seenRefs` is the grader's rule for what a result shows,
// applied to the run's own lines (it lives in e1/grader/grade.mjs, which this module imports for that rule only).
// Ticket 28e adds a flag per lookalike of the proposed cause that no tool the run read could rule out
// (e1/lookalikes.mjs), judged from the same lines.
import { canonicalJson } from './canonical.mjs';
import { seenRefs } from './grader/grade.mjs';
import { notRuledOut, readTools } from './lookalikes.mjs';
import { CAUSE, WHY, inr } from './notices.mjs';
import { POLICY } from './policy.mjs';
import { sha256 } from './run-log.mjs';

const orders = ids => ids.map(id => `#${id}`).join(', ');
export const TEMPLATE = { order_confirmed: 'order confirmed', payment_retry: 'please retry your payment', refund_on_its_way: 'your refund is on its way' };
// What each effect leaves behind once it runs, in the merchant's words.
export const END = {
  capture_payments: e => `Payments captured on orders ${orders(e.order_ids)}`,
  mark_orders_paid: e => `Orders ${orders(e.order_ids)} marked paid`,
  enable_webhook: () => 'The Razorpay webhook enabled',
  update_plugin: () => 'The Razorpay plugin updated',
  rollback_deploy: e => `Deploy #${e.deploy_id} rolled back`,
  notify: e => `Customers of orders ${orders(e.order_ids)} sent "${TEMPLATE[e.template] ?? e.template}" (simulated, masked)`,
};
// Why code turned a yes into a no, or ended the wait (e1/approval.mjs decide, e1/session.mjs), in the merchant's words.
const DECLINED = { ...Object.fromEntries(Object.entries(WHY).filter(([, text]) => typeof text === 'string')),
  expired: 'the proposal expired', targets_changed: 'the orders changed after it was priced',
  escalation_unconfirmed: 'a second confirmation was missing', switch_on: 'the operator had paused approvals',
  switch_unreadable: "the operator's switch could not be read", stop_on: 'the stop was on', stop_unreadable: 'the stop could not be read' };
const limits = POLICY.escalate_above;
export const ESCALATION = {
  captured_paise: p => `It captures ${inr(p.captured_paise)}, above ${inr(limits.captured_paise)}`,
  orders: p => `It touches ${p.orders} orders, above ${limits.orders}`,
  notices: p => `It sends ${p.notices} customer updates, above ${limits.notices}`,
};
export const FLAG = {
  rupees_over_gap: p => `It recovers ${inr(p.recoverable_paise)}, more than ${POLICY.rupees_over_gap_x100 / 100}× the dip's gap of ${inr(p.gap_paise)}`,
  deadline_soon: () => `It expires within ${POLICY.deadline_soon_s / 3600} h of being priced`,
  born_expired: () => 'It had expired before it was shown: it will not run',
  escalation: () => 'It needs a second confirmation for each limit below',
  repeat: (_, dip) => `You rejected this same fix before (dip ${dip})`,
};
// A lookalike the run never ruled out (e1/lookalikes.mjs): what tells it apart, which the run never read.
const lookalikeText = p => `Lookalike not ruled out: ${p.lookalike === 'none' ? "the store's normal rhythm" : CAUSE[p.lookalike] ?? p.lookalike.replaceAll('_', ' ')}. Nothing the run read shows ${p.tells}`;

// One effect set as a comparable string: effects in a fixed order, each with its orders sorted.
const effectSet = effects => canonicalJson(effects.map(e => canonicalJson({ ...e, order_ids: [...e.order_ids].sort((a, b) => a - b) })).sort());

// The dip whose fix, with this same effect set, the merchant rejected earlier in `view` (section 5 decision 4), or null.
export function repeatOf(view, priced, runId) {
  const rejected = new Set(view.filter(e => e.type === 'fix_finished' && e.provenance === 'person' && !e.approved).map(e => e.run_id));
  const same = view.find(e => e.type === 'notice' && e.template === 'proposal_ready' && e.run_id !== runId && rejected.has(e.run_id)
    && effectSet(e.figures.priced.proposal.effects) === effectSet(priced.proposal.effects));
  return same?.dip ?? null;
}

// The card for the open dip at the cursor, or null when its last investigation has asked for no decision. `run` is
// the proposing run's lines as far as the session binds them ({ events, broken }); `now` is the case clock.
// `baseline(runId, priced)` is the checklist's answer beside the fix (e1/view-baseline.mjs), or null for none.
export function cardOf({ view, dip, run, now, baseline = () => null }) {
  const ready = dip?.last && view.findLast(e => e.type === 'notice' && e.template === 'proposal_ready' && e.run_id === dip.last.run_id);
  if (!ready) return null;
  const { priced, priced_hash } = ready.figures, { proposal } = priced;
  const finished = view.findLast(e => e.type === 'fix_finished' && e.run_id === ready.run_id) ?? null;
  const logged = run.events.findLast(e => e.type === 'priced_proposal');
  const fromLog = logged && Object.fromEntries(Object.entries(logged).filter(([k]) => !['type', 'seq', 'prev'].includes(k)));
  const broken = sha256(canonicalJson(priced)) !== priced_hash ? 'The priced proposal does not match the hash it was sent with'
    : run.broken ? `The run log could not be read: ${run.broken.reason}`
      : !fromLog || sha256(canonicalJson(fromLog)) !== priced_hash ? "The priced proposal is not the run log's" : null;
  // Whether a record was read is known only from a whole run log; otherwise each citation is unchecked (null). The
  // tools it read flag lookalikes only from the log the price binds: none when the card is broken.
  let seen = null, read = null;
  if (!run.broken) try { seen = seenRefs(run.events); } catch { seen = null; }
  if (!broken) try { read = readTools(run.events); } catch { read = null; }
  const repeat = repeatOf(view, priced, ready.run_id);
  return {
    run_id: ready.run_id, priced_hash, broken,
    end_state: { recoverable_paise: priced.recoverable_paise, recoverable_orders: priced.recoverable_orders,
      captured_paise: priced.captured_paise, kind_of_action: priced.kind_of_action,
      effects: proposal.effects.map(e => END[e.type]?.(e) ?? e.type.replaceAll('_', ' ')) },
    cause: CAUSE[proposal.cause] ?? (proposal.cause === 'none' ? 'nothing changed' : 'unclear'),
    agent: { summary: proposal.summary, cause_note: proposal.cause_note },
    cited: proposal.evidence_ids.map(ref => ({ ref, read: seen ? seen.has(ref) : null })),
    flags: [...[...priced.flags, ...(repeat === null ? [] : ['repeat'])].map(flag => ({ flag, text: FLAG[flag]?.(priced, repeat) ?? flag.replaceAll('_', ' ') })),
      ...(read ? notRuledOut(proposal.cause, read) : []).map(p => ({ flag: 'lookalike', lookalike: p.lookalike, text: lookalikeText(p) }))],
    escalations: priced.escalations.map(name => ({ name, text: ESCALATION[name]?.(priced) ?? name.replaceAll('_', ' ') })),
    asks: proposal.asks.map(a => ({ order_id: a.order_id, reason: a.reason })),
    baseline: baseline(ready.run_id, priced),
    expiry: priced.expiry, left_s: Math.max(0, priced.expiry - now),
    decided: finished && (finished.approved ? 'approved' : finished.provenance === 'person' ? 'rejected' : finished.reason),
    declined: finished && !finished.approved && finished.provenance !== 'person' ? DECLINED[finished.reason] ?? String(finished.reason).replaceAll('_', ' ') : null,
    decidable: !finished && !broken && now < priced.expiry,
  };
}
