// Ticket 17: the priced proposal, the approval record and the check the executor (ticket 18) calls before it acts
// (section 5 decisions 2, 3 and 6; section 6 item 6; section 7 decisions 1 and 16; ADR 0005). After the loop returns
// `proposed` the runner, never the agent, writes two run-log events in this order: `priced_proposal`, what the
// approver sees, all of it from code; then `decision`, which for a yes holds the approval record. The record binds
// the priced proposal by hash and the run log up to it, and the state of every record an effect touches, so the
// executor refuses a changed proposal, a second execution and a world that moved under the approval.
//
// The agent cannot reach this module: no module the loop or the toolset loads imports it (a test walks the import
// graph), and no tool holds the run log, so nothing the model asks for can write a `decision`.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { sumPaise } from './answer-key.mjs';
import { canonicalJson } from './canonical.mjs';
import { readEach, requireControls } from './controls.mjs';
import { POLICY, POLICY_VERSION, policyFlags } from './policy.mjs';
import { sha256 } from './run-log.mjs';
import { orderStates, paymentOf, priceProposal } from './tools/pricing.mjs';

const hash = value => sha256(canonicalJson(value));
const ids = (effects, type = null) => [...new Set(effects.filter(e => type === null || e.type === type).flatMap(e => e.order_ids))]
  .sort((a, b) => a - b);
const read = async (reply, what) => {
  const answer = await reply;
  requireThat(answer.ok, `approval: the backend refused ${what}`);
  return answer.body;
};

// Every record the proposal's effects touch, as the backend shows it now (section 5 decision 2): each targeted
// order with its latest payment, and the webhook, the plugins or the latest deploy when an effect changes them.
// Nothing in it depends on the clock alone, so it changes only when one of those records does.
export async function targetState({ effects }, backend) {
  const types = new Set(effects.map(e => e.type));
  const orders = [];
  for (const id of ids(effects)) orders.push({ order: await read(backend.wcGetOrder(id), `order ${id}`), payment: await paymentOf(backend, id) });
  return {
    orders,
    ...(types.has('enable_webhook') && { webhook: await read(backend.fetchWebhook(), 'the webhook') }),
    ...(types.has('update_plugin') && { plugins: (await read(backend.wcSystemStatus(), 'the system status')).plugins }),
    ...(types.has('rollback_deploy') && { deploy: await latestDeploy(backend) }),
  };
}

async function latestDeploy(backend) {
  let last = null;
  for (let offset = 0; ; offset += 100) {
    const page = await read(backend.listDeploys({ per_page: 100, offset }), 'the deploy log');
    last = page.at(-1) ?? last;
    if (page.length < 100) return last;
  }
}

// The customers a `notify` effect would reach (section 5 decision 10): the targeted orders' billing emails, never
// an address the agent wrote. The world has no opt-out flag yet (handed to section 1), so none is removed.
async function recipients(effects, backend) {
  const emails = [];
  for (const id of ids(effects, 'notify')) emails.push((await read(backend.wcGetOrder(id), `order ${id}`)).customer.email.toLowerCase());
  return [...new Set(emails)].sort();
}

// Section 5 decision 6: the earliest capture deadline among the payments the proposal captures, with no margin, or
// a day after pricing when it captures nothing. A payment held authorized is refunded when the capture window ends.
async function expiryOf(effects, backend, now) {
  const { manual_capture_timeout_minutes: minutes } = await read(backend.fetchCaptureSettings(), 'the capture settings');
  const deadlines = [];
  for (const id of ids(effects, 'capture_payments')) {
    const payment = await paymentOf(backend, id);
    if (payment?.status === 'authorized') deadlines.push(payment.created_at + minutes * 60);
  }
  return deadlines.length > 0 ? Math.min(...deadlines) : now + POLICY.expiry_without_capture_s;
}

// The priced proposal for an accepted proposal (the loop's `proposal` arguments), read through `backend` at the
// proposal's clock: its kind and rupees from priceProposal, the money it captures, its orders and recipients, its
// expiry and the policy's escalations and flags. `gapPaise` is the trigger record's `gap_paise`.
export async function pricedProposal(proposal, { backend, gapPaise = null }) {
  const now = await backend.now();
  const priced = await priceProposal(proposal, { backend });
  const capturing = [...(await orderStates(backend, ids(proposal.effects, 'capture_payments'))).values()]
    .filter(s => s.payment_status === 'authorized');
  const to = await recipients(proposal.effects, backend);
  const expiry = await expiryOf(proposal.effects, backend, now);
  const figures = { captured_paise: sumPaise(capturing), orders: ids(proposal.effects).length, notices: to.length };
  return { proposal, proposal_hash: hash(proposal), now, ...priced, ...figures, recipient_set_hash: hash(to),
    target_state_hash: hash(await targetState(proposal, backend)), gap_paise: gapPaise,
    expiry, ...policyFlags({ ...figures, recoverable_paise: priced.recoverable_paise, gap_paise: gapPaise, now, expiry }),
    policy_version: POLICY_VERSION };
}

const nonceOf = (runId, head) => sha256(`approval|${runId}|${head}`);
const LOG_FIELDS = new Set(['type', 'seq', 'prev']);
const withoutLogFields = event => Object.fromEntries(Object.entries(event).filter(([key]) => !LOG_FIELDS.has(key)));

// Writes or reuses `priced_proposal`, then the decision on it, and returns the decision event's fields. `header` is the run
// log's header; `stateHash` is the simulator's world-state hash, recorded and never checked (section 5 decision 2).
// `by` is { provenance: 'person' | 'fixed_rule', approver, approved, confirmed, reason }: a yes confirms the
// escalations in `confirmed`, a no keeps an optional reason. Code turns a yes into a no, with its reason, when the
// proposal has expired (it is graded and never executed), when its targets moved since it was priced (the approver
// saw other figures), or when an escalation is left unconfirmed. The operator's global switch (`controls`,
// e1/controls.mjs) blocks every new yes, as `switch_on`, and so does a switch that cannot be read, as
// `switch_unreadable` (section 5 decision 9). The merchant's stop on this run blocks it too, as `stop_on`, or
// `stop_unreadable`: a yes given while the stop is on would be spent by the executor's halt before its first
// operation, with nothing run. Each reason names the control that failed. Every read happens before the first line
// is written in an eval. A session presents its already logged price while waiting for a person.
export async function decide({ log, header, priced, backend, controls, stateHash = null, by, pricedEvent = null }) {
  requireThat(['person', 'fixed_rule'].includes(by.provenance) || (by.provenance === 'code' && by.approved === false && pricedEvent), `approval: unknown provenance ${by.provenance}`);
  requireControls(controls);
  const now = await backend.now(), targets = by.approved ? hash(await targetState(priced.proposal, backend)) : null;
  const confirmed = [...(by.confirmed ?? [])].sort(), world = stateHash ? stateHash() : null;
  const each = by.approved ? await readEach(controls) : { switch: false, stop: false };
  const blocked = !by.approved ? null : each.switch ? 'switch_on' : each.switch === null ? 'switch_unreadable'
    : each.stop ? 'stop_on' : each.stop === null ? 'stop_unreadable' : now >= priced.expiry ? 'expired' : targets !== priced.target_state_hash ? 'targets_changed'
    : !priced.escalations.every(x => confirmed.includes(x)) ? 'escalation_unconfirmed' : null;
  // Nothing yields between checking the logged price and writing its single decision.
  if (pricedEvent) requireThat(pricedEvent.type === 'priced_proposal' && pricedEvent.seq === log.seq - 1
    && hash(pricedEvent) === log.head && hash(withoutLogFields(pricedEvent)) === hash(priced), 'approval: price is not the current run-log entry');
  const priceSeq = (pricedEvent ?? log.append('priced_proposal', priced)).seq;
  const fields = !by.approved ? { approved: false, provenance: by.provenance, reason: by.reason ?? null }
    : blocked ? { approved: false, provenance: 'code', reason: blocked }
      : { approved: true, approval: {
        proposal_hash: priced.proposal_hash, priced_hash: hash(priced), priced_proposal: priceSeq, log_head: log.head,
        run_id: header.run_id, case_id: header.case_id ?? null, world_version: header.world_version ?? null,
        harness_version: header.harness_version ?? null, policy_version: priced.policy_version,
        target_state_hash: priced.target_state_hash, world_state_hash: world, recipient_set_hash: priced.recipient_set_hash,
        // Deterministic, so a stub-model replay writes the same bytes; single use comes from the log, not the nonce.
        nonce: nonceOf(header.run_id, log.head), expiry: priced.expiry, approved_at: now,
        approver: by.approver ?? null, provenance: by.provenance, confirmed_escalations: confirmed } };
  log.append('decision', fields);
  return fields;
}

// Section 5 decision 3: in eval runs every well-formed priced proposal is approved at once, escalations included,
// with the case clock standing still.
export const fixedRule = priced => ({ provenance: 'fixed_rule', approver: 'fixed_rule', approved: true, confirmed: priced.escalations });

// What the executor calls before its first operation, with the run log's events so far and the proposal it is about
// to run, against the backend as of now: { ok: true, approval } or { ok: false, refusal }. Refusals:
// `not_approved` (no yes), `proposal_changed` (the proposal or the logged priced proposal no longer hashes to what
// was approved), `approval_mismatch` (the record does not name this run log's priced proposal and head, or another
// policy version), `stopped` (a stop, the switch or an unreadable read halted an execution under it, even before its
// first operation: going on needs a fresh approval), `approval_used` (an operation already ran under it), `expired`, `escalation_unconfirmed`,
// `targets_changed`. It guards the start of an execution: resuming after a crash, where this proposal's own landed
// operations have changed its targets, is the executor's (ticket 18), which reconciles before it goes on.
export async function checkApproval({ events, proposal, backend }) {
  const refuse = refusal => ({ ok: false, refusal });
  const pricedEvent = events.find(e => e.type === 'priced_proposal'), decision = events.find(e => e.type === 'decision');
  if (!pricedEvent || decision?.approved !== true) return refuse('not_approved');
  const { approval } = decision, priced = withoutLogFields(pricedEvent);
  if (hash(proposal) !== approval.proposal_hash || priced.proposal_hash !== approval.proposal_hash || hash(priced) !== approval.priced_hash) {
    return refuse('proposal_changed');
  }
  const header = events.find(e => e.type === 'header');
  if (approval.priced_proposal !== pricedEvent.seq || approval.log_head !== decision.prev || approval.run_id !== header?.run_id
    || approval.nonce !== nonceOf(header.run_id, decision.prev) || approval.policy_version !== POLICY_VERSION) return refuse('approval_mismatch');
  if (events.some(e => e.type === 'stop' && e.seq > decision.seq)) return refuse('stopped');
  if (events.some(e => e.type === 'op_intent' && e.seq > decision.seq)) return refuse('approval_used');
  if (await backend.now() >= approval.expiry) return refuse('expired');
  if (!priced.escalations.every(x => approval.confirmed_escalations.includes(x))) return refuse('escalation_unconfirmed');
  if (hash(await targetState(proposal, backend)) !== approval.target_state_hash) return refuse('targets_changed');
  return { ok: true, approval };
}
