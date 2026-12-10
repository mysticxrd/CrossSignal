// Ticket 28f (section 5 decision 11): the checklist baseline on the approval card, from the logs alone. The session's
// `baseline` event names the checklist's run log and binds it by head; that log must end at one proposal with no
// decision, and the event's figures must price that very proposal (by hash). The card then lists the checklist's
// answer and where it differs from the priced fix: cause, kind, orders and rupees. Anything short of that is "the
// checklist couldn't run", which never blocks the decision.
import { canonicalJson } from './canonical.mjs';
import { CAUSE, inr } from './notices.mjs';
import { sha256 } from './run-log.mjs';
import { kindOfAction } from './tools/pricing.mjs';

// A kind of action (e1/tools/pricing.mjs KINDS) in the merchant's words.
export const KIND = Object.freeze({ no_change: 'no change', recover_payments: 'recover payments',
  update_plugin_and_recover: 'update the plugin and recover payments',
  roll_back_and_recover: 'roll back the deploy and recover payments', restore_webhook: 'restore the webhook',
  roll_back_deploy: 'roll back the deploy', notify_customers: 'tell customers', mixed: 'a mix of actions' });
const causeText = cause => CAUSE[cause] ?? (cause === 'none' ? 'nothing changed' : 'unclear');
const ordersOf = effects => [...new Set(effects.flatMap(e => e.order_ids))].sort((a, b) => a - b);
const ordersText = ids => (ids.length ? ids.map(id => `#${id}`).join(', ') : 'none');
const COULDNT = "The checklist couldn't run";

// The checklist's answer beside `priced` (the fix's priced proposal) for the fix of `runId`, or null when the session
// ran none at this cursor. `read(runId, head)` returns that run log's `{ events, broken }` up to `head` (view.mjs runAt).
export function baselineOf({ view, runId, priced, read }) {
  const event = view.findLast(e => e.type === 'baseline' && e.run_id === runId);
  if (!event) return null;
  const { run_id, status, head, figures } = event.baseline;
  const fail = why => ({ ran: false, text: `${COULDNT}${why ? `: ${why}` : ''}.` });
  if (status !== 'proposed' || !figures || !head) return fail(status === 'proposed' ? null : String(status).replaceAll('_', ' '));
  let run;
  try { run = read(run_id, head); } catch { return fail('its run log could not be read'); }
  if (run.broken) return fail(`its run log breaks at seq ${run.broken.seq}`);
  const proposals = run.events.filter(e => e.type === 'proposal');
  if (proposals.length !== 1 || run.events.some(e => e.type === 'priced_proposal' || e.type === 'decision')) return fail('its run log is not a lone proposal');
  const proposal = proposals[0].arguments;
  if (sha256(canonicalJson(proposal)) !== figures.proposal_hash || kindOfAction(proposal.effects.map(e => e.type)) !== figures.kind_of_action) {
    return fail('its figures are not its proposal\'s');
  }
  const mine = { cause: proposal.cause, kind: figures.kind_of_action, orders: ordersOf(proposal.effects), rupees: figures.recoverable_paise };
  const theirs = { cause: priced.proposal.cause, kind: priced.kind_of_action, orders: ordersOf(priced.proposal.effects), rupees: priced.recoverable_paise };
  const words = { cause: causeText, kind: k => KIND[k] ?? k.replaceAll('_', ' '), orders: ordersText, rupees: inr };
  const differs = Object.keys(words).filter(field => canonicalJson(mine[field]) !== canonicalJson(theirs[field]))
    .map(field => ({ field, fix: words[field](theirs[field]), checklist: words[field](mine[field]) }));
  return { ran: true, run_id, cause: words.cause(mine.cause), kind: words.kind(mine.kind),
    rupees: words.rupees(mine.rupees), recoverable_orders: figures.recoverable_orders.length, differs };
}
