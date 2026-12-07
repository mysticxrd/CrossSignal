// Ticket 27a (section 8 decisions 4 and 12; section 5 decision 6): the notices a demo session gives the merchant.
// A notice is urgent when the merchant has something to decide or do, and quiet when a question has been answered;
// a trigger alone gives none, and neither does a completed execution or a reopened dip (its fresh run's notice
// follows). Every notice comes from a fixed template with figures from records, never from model text, and lands
// in a simulated phone inbox: nothing is sent, and the line says so ("planned: WhatsApp"). This module imports
// nothing that can reach a network, and a test walks its imports to keep it so.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { WORLD_VERSION } from './world.mjs';

// Every notice section 8 names, by template, with its urgency. Templates join TEXT as the slice that sends them
// lands (27b: no cause, wait, watch; 27c: the proposal, its expiry and an unlanded execution).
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
const ist = unix => `${new Date((unix + WORLD_VERSION.utc_offset_s) * 1000).toISOString().slice(0, 16).replace('T', ' ')} IST`;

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
  context_overflow: 'it read more than it could hold',
});
const why = reason => WHY[reason] ?? 'it ended without a usable proposal';
const TEXT = {
  failed: f => [dipText(f), `Our investigation couldn't finish: ${why(f.reason)}. Please check by hand:`,
    ...CHECK_BY_HAND.map((line, i) => `${i + 1}. ${line}`)].join('\n'),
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
