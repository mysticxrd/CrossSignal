// Ticket 27a (section 8 decisions 4 and 12; section 5 decision 6): the notices a demo session gives the merchant.
// A notice is urgent when the merchant has something to decide or do, and quiet when a question has been answered;
// a trigger alone gives none, and neither does a completed execution or a reopened dip (its fresh run's notice
// follows). Every notice comes from a fixed template with figures from records, never from model text, and lands
// in a simulated phone inbox: nothing is sent, and the line says so ("planned: WhatsApp"). This module imports
// nothing that can reach a network, and a test walks its imports to keep it so.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { WORLD_VERSION } from './world.mjs';

// Every notice section 8 names, by template, with its urgency.
export const URGENCY = Object.freeze({
  proposal_ready: 'urgent', expiry_soon: 'urgent', failed: 'urgent', expired: 'urgent', unlanded: 'urgent',
  no_cause: 'quiet', wait: 'quiet', watch_closed: 'quiet',
});
// What happens with no notice at all.
export const SILENT = Object.freeze(['execution_completed', 'reopened']);

export const DELIVERY = Object.freeze({ channel: 'simulated_inbox', sent: false, planned: 'whatsapp' });

// What the merchant checks by hand when the investigation couldn't finish: one line per kind of cause the world
// holds, in the order a person would look. Fixed: the failure notice cannot be switched off or reworded by a run.
export const CHECK_BY_HAND = Object.freeze([
  'Razorpay: payments stuck at "authorized" that were never captured.',
  'WooCommerce: orders still "pending payment" whose Razorpay payment went through.',
  'Razorpay: whether your webhook is active and delivering.',
  'Your latest deploy, and any plugin update, against the hour the dip began.',
  'Razorpay: failure rates by payment method, for a bank or UPI outage.',
]);

// Whole rupees as whole rupees, anything else to two decimals.
export const inr = paise => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const ist = unix => `${new Date((unix + WORLD_VERSION.utc_offset_s) * 1000).toISOString().slice(0, unix % 60 ? 19 : 16).replace('T', ' ')} IST`;

// The dip as its trigger record states it: the figures every notice about a dip repeats.
export const dipFigures = record => ({
  dip_from: record.dip_window.from, dip_to: record.dip_window.to, dip_revenue_paise: record.dip_revenue_paise,
  comparison_revenue_paise: record.comparison_revenue_paise, gap_pct: record.gap_pct,
});
const dipText = f => `Store revenue from ${ist(f.dip_from)} to ${ist(f.dip_to)} was ${inr(f.dip_revenue_paise)}, `
  + `${f.gap_pct}% below the same 24 h a week earlier (${inr(f.comparison_revenue_paise)}).`;

// Why an investigation couldn't finish, in the merchant's words, by the status its last run ended with (a void
// status twice over when it was not scored), or `not_admitted`; the code itself stays in the figures. Every other
// fail status is a run that ended without a usable proposal.
export const WHY = Object.freeze({
  not_admitted: 'the spending limit left no room for it',
  provider_unavailable: 'the model provider failed twice',
  spend_ceiling_reached: 'it reached the spending limit',
  model_version_changed: 'the model changed while it ran',
  reservation_bound_broken: 'its spending check failed',
  ledger_unavailable: 'the spending ledger could not be read',
  run_timeout: 'it ran out of time',
  fix_check_failed: 'the session could not finish checking the fix',
  context_overflow: 'it read more than it could hold',
  run_cap: f => `it has already run ${f.runs} times on this dip`,
  past_last_now: 'the simulated store has no days left to investigate',
  clock_ended: 'the simulated store ran out of time for a decision',
  targets_changed: 'the affected records changed after the fix was priced',
  escalation_unconfirmed: 'the fix needed a second confirmation',
  switch_on: 'the operator paused approvals',
  switch_unreadable: 'the operator switch could not be read',
  stop_on: 'the merchant stopped this fix',
  stop_unreadable: 'the merchant stop could not be read',
});
const why = f => { const text = WHY[f.reason] ?? 'it ended without a usable proposal'; return typeof text === 'function' ? text(f) : text; };
// Why a watch stayed uncertain (e1/watch.mjs watchVerdict), in the merchant's words.
export const UNSURE = Object.freeze({
  insufficient_future: 'the simulated store has no days left to compare',
  sale_week: 'the sale week makes the comparison unreliable',
  no_clean_baseline: 'there are too few comparable weeks',
  between_thresholds: 'revenue is between its usual level and a new dip',
});
export const CAUSE = {
  plugin_670: 'Razorpay plugin issue #670', late_authorization: 'late payment authorizations',
  webhook_disabled: 'a disabled webhook', webhook_delayed: 'delayed webhook deliveries',
  upi_outage: 'a payment method outage', traffic_drop: 'a drop in traffic', bad_deploy: 'a faulty deploy',
};
const ACTION = {
  capture_payments: 'capture payments', mark_orders_paid: 'mark orders paid', enable_webhook: 'enable the webhook',
  update_plugin: 'update the plugin', rollback_deploy: 'roll back the deploy', notify: 'prepare customer updates',
};
const TEXT = {
  failed: f => [dipText(f), `Our investigation couldn't finish: ${why(f)}. Please check by hand:`,
    ...CHECK_BY_HAND.map((line, i) => `${i + 1}. ${line}`)].join('\n'),
  proposal_ready: ({ priced, ...f }) => `${dipText(f)} Suspected cause: ${CAUSE[priced.proposal.cause] ?? 'unclear'}. `
    + `Proposed fix: ${priced.proposal.effects.map(e => ACTION[e.type]).join(', ')}. Recoverable: ${inr(priced.recoverable_paise)}. `
    + `Approve or reject by ${ist(priced.expiry)}.${priced.escalations.length ? ' This fix needs a second confirmation.' : ''}`,
  expiry_soon: f => `${dipText(f)} Approval expires at ${ist(f.expiry)}. Approve or reject before then.`,
  expired: f => `${dipText(f)} The proposal expired at ${ist(f.expiry)}. No changes were made.`,
  unlanded: f => `${dipText(f)} ${f.landed === 'mismatch' ? 'Verification found a mismatch' : f.execution === 'partially_applied'
    ? 'Only part of the fix was applied' : 'The fix could not be completed'}. Please check the affected records.`,
  no_cause: f => `${dipText(f)} Nothing is broken: our investigation found no change behind it. We'll watch revenue for 48 h from ${ist(f.watch_from)}.`,
  wait: f => `${dipText(f)} Our investigation will look again at ${ist(f.recheck_at)}. Nothing to do until then.`,
  watch_closed: f => `${dipText(f)} ${f.fixed === 'resolved' ? 'Revenue is back to its usual level'
    : `We couldn't tell whether revenue is back to normal: ${UNSURE[f.reason] ?? 'the watch could not be read'}. Nothing needs doing now`}`
    + ` (the 48 h from ${ist(f.watch_from)}).`,
};

// The notice line's fields for `template` with `figures`: its urgency, its text and how it was delivered (not at
// all). The caller adds where it belongs (`at`, `dip`, `run_id`).
export function notice(template, figures) {
  requireThat(Object.hasOwn(TEXT, template), `notices: no template ${template}`);
  return { template, urgency: URGENCY[template], figures, text: TEXT[template](figures), ...DELIVERY };
}

// The simulated phone inbox at `cursor` (a session-log seq): every notice written up to it, newest first. Urgent
// notices buzz; quiet ones sit.
export const inbox = (events, cursor = Infinity) => events.filter(e => e.type === 'notice' && e.seq <= cursor).reverse()
  .map(e => ({ seq: e.seq, at: e.at, dip: e.dip, template: e.template, urgency: e.urgency, buzz: e.urgency === 'urgent', text: e.text }));
