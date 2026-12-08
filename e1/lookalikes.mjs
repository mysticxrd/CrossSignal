// Ticket 28e (section 5 decision 11, `lookalike-from-reads`): which causes look alike and the reads that tell them
// apart, as fixed code. The card flags "lookalike not ruled out" when the proposing run never made any of a pair's
// reads. The table comes from how each cause changes the world (e1/case.mjs), never from an answer key or a case: a
// read here is a tool whose result shows the fact that differs, whatever the case. Whether that fact was then read
// right is the merchant's call; the flag says only that the run never looked.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { CAUSE_KINDS } from './case.mjs';

// The two that fail an order while its payment is held authorized: the plugin's version (a plugin update is a
// deploy), or how long after it was made the payment was authorized (#670's at once, a late one after the bank's
// timeout).
const PLUGIN_OR_LATE = Object.freeze({ tells: 'which plugin version is active, or how late the payments were authorized',
  reads: Object.freeze(['wc_system_status', 'list_deploys', 'late_authorizations']) });
// A late payment fails at the bank's timeout before it turns authorized, as an outage's does: whether the failed
// payments are still failed or now held authorized, across the window: one payment looked up by id shows only itself.
const LATE_OR_OUTAGE = Object.freeze({ tells: 'whether the failed payments stayed failed or turned authorized later',
  reads: Object.freeze(['late_authorizations', 'compare_records', 'payment_outcomes', 'fetch_all_payments']) });
// Both leave orders pending whose payment was captured: whether the deliveries fail, or only arrive late.
const DISABLED_OR_DELAYED = Object.freeze({ tells: 'whether the webhook is disabled or failing, or only late',
  reads: Object.freeze(['webhook_deliveries', 'webhook_delivery_stats']) });

const pair = (lookalike, how) => Object.freeze({ lookalike, ...how });
// Every cause a case can inject, each with its lookalikes: the members are e1/development.mjs's (2 cases each), and the
// traffic drop and the bad deploy have none. `none` is the store's normal rhythm, whose background payment failures
// carry the outage's error, so only the count beside the week before tells them apart.
export const LOOKALIKES = Object.freeze({
  plugin_670: Object.freeze([pair('late_authorization', PLUGIN_OR_LATE)]),
  late_authorization: Object.freeze([pair('plugin_670', PLUGIN_OR_LATE), pair('upi_outage', LATE_OR_OUTAGE)]),
  webhook_disabled: Object.freeze([pair('webhook_delayed', DISABLED_OR_DELAYED)]),
  webhook_delayed: Object.freeze([pair('webhook_disabled', DISABLED_OR_DELAYED)]),
  upi_outage: Object.freeze([pair('late_authorization', LATE_OR_OUTAGE),
    pair('none', { tells: 'whether payment failures rose above the week before', reads: Object.freeze(['payment_outcomes']) })]),
  traffic_drop: Object.freeze([]),
  bad_deploy: Object.freeze([]),
});
for (const kind of CAUSE_KINDS) requireThat(Object.hasOwn(LOOKALIKES, kind), `lookalikes: cause ${kind} has no row`);

// Every tool a run read: a call whose result was shown with a result in it. A refused call (an envelope with no
// `result`) or one that threw shows nothing, as e1/grader/grade.mjs seenRefs has it.
export function readTools(events) {
  const bySeq = new Map(events.map(e => [e.seq, e]));
  const read = new Set();
  for (const outcome of events.filter(e => e.type === 'call_outcome' && e.shown && e.result !== undefined)) {
    if (JSON.parse(outcome.result).result !== undefined) read.add(bySeq.get(outcome.intent).tool);
  }
  return read;
}

// The lookalikes of `cause` that a run which read `read` (a Set of tool names) never ruled out, each with what tells
// them apart and the reads that would have. A cause with no row (none, other) has none.
export const notRuledOut = (cause, read) => (LOOKALIKES[cause] ?? []).filter(p => !p.reads.some(tool => read.has(tool)));
