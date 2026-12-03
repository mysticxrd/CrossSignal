// Ticket 18a: the executor applies an approved proposal once (spec section 1 step 6; section 5 decisions 5 and 9;
// section 6 item 6; section 7 decisions 1-2). It checks every effect before its first write, then applies the
// operations in the fixed order, each under an idempotency key with an `op_intent` line on disk before the backend
// call and an `op_outcome` line after it. It stops at the first refusal and undoes nothing. After a crash, resume()
// re-reads the backend (the simulator rebuilt from its journal, F1) and logs an operation that already landed as
// `reconciled`, never sending it again.
//
// This slice applies captures, the one write the backend has. Every other effect is refused at the check, before any
// write, as `effect_not_built`: mark-paid is ticket 18b, the config effects and notices 18c.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { checkApproval } from './approval.mjs';
import { sha256 } from './run-log.mjs';
import { paymentOf } from './tools/pricing.mjs';

// The fixed order is section 5 decision 5's: plugin/deploy, then webhook, then per order capture then mark-paid,
// then notices. With captures alone it is order id order, so it never depends on how the agent listed the orders.
const BUILT = new Set(['capture_payments']);

// The key names one operation under one approval: the same proposal, approval and target give the same key on every
// attempt, so a resume finds the operation it announced, and a stub-model replay writes the same bytes.
export const opKey = (nonce, op, target) => `op_${sha256(`${nonce}|${op}|${target}`).slice(0, 32)}`;

// Whether the capture this operation makes is in the backend now. The re-read is the only proof an operation landed
// when its reply was lost (Razorpay capture has no idempotency key; its fix for a repeat is to fetch the payment).
async function captured(backend, op) {
  const reply = await backend.fetchPayment(op.payment_id);
  return reply.ok && reply.body.status === 'captured' && reply.body.amount_paise === op.amount_paise;
}

// A view of the backend as it stood before this proposal's own captures: each payment an `op_intent` announced that
// now shows captured shows the record that intent saved from before it. A resume checks the approval through it, so
// the targets count as unchanged when the only change is what this proposal's landed operations made (section 6
// item 6), and a capture nobody announced still refuses as `targets_changed`. The saved record, not a guess at what
// a capture changes, keeps this exact on any backend.
function beforeOwn(backend, intents) {
  const before = new Map(intents.map(e => [e.payment_id, e.before]));
  const undo = p => (before.has(p.id) && p.status === 'captured' ? before.get(p.id) : p);
  const mapReply = (reply, f) => (reply.ok ? { ...reply, body: f(reply.body) } : reply);
  return Object.freeze({ ...backend,
    fetchPayment: async id => mapReply(await backend.fetchPayment(id), undo),
    fetchOrderPayments: async id => mapReply(await backend.fetchOrderPayments(id), b => ({ ...b, items: b.items.map(undo) })) });
}

// Every operation the proposal makes, in the fixed order, or the first effect that cannot run. Reads only. A capture
// target whose payment is already captured needs no operation (the late authorization's pending-but-captured
// orders); any status but authorized or captured cannot be captured, and refuses the whole proposal.
async function plan(proposal, backend, nonce) {
  const unbuilt = proposal.effects.find(e => !BUILT.has(e.type));
  if (unbuilt) return { refusal: 'effect_not_built', detail: { effect: unbuilt.type } };
  const ops = [];
  const orderIds = [...new Set(proposal.effects.filter(e => e.type === 'capture_payments').flatMap(e => e.order_ids))]
    .sort((a, b) => a - b);
  for (const order_id of orderIds) {
    const payment = await paymentOf(backend, order_id);
    if (payment?.status === 'captured') continue;
    if (payment?.status !== 'authorized') {
      return { refusal: 'not_capturable', detail: { order_id, payment_status: payment?.status ?? null } };
    }
    ops.push({ op: 'capture_payment', effect: 'capture_payments', order_id, payment_id: payment.id,
      amount_paise: payment.amount_paise, key: opKey(nonce, 'capture_payment', payment.id), before: payment });
  }
  return { ops };
}

// The intent names the operation and saves its target as it stood, which a resume needs (beforeOwn).
const intentOf = op => ({ key: op.key, op: op.op, effect: op.effect, order_id: op.order_id, payment_id: op.payment_id,
  amount_paise: op.amount_paise, before: op.before });

// Sends one announced operation and writes its outcome. A 200 has landed. Anything else re-reads before deciding
// (section 6 item 6): found landed it is `reconciled`, the rule for "already captured" with our intent pending. A
// definite refusal (4xx) not found landed is `refused`. An ambiguous result (section 6: a timeout, a reset after
// sending, a 5xx) not found landed is unknown, since the write may still land: it gets no outcome, the intent stays
// open, and execution stops for a resume to re-read it. Eval runs never retry.
async function send(log, backend, op, intent) {
  let reply;
  try { reply = await backend.capturePayment({ payment_id: op.payment_id, amount_paise: op.amount_paise }); } catch { reply = null; }
  const ambiguous = !reply || !(reply.http < 500);
  const outcome = reply?.ok ? 'landed' : await captured(backend, op) ? 'reconciled' : ambiguous ? 'unknown' : 'refused';
  if (outcome === 'unknown') return outcome;
  log.append('op_outcome', { intent, key: op.key, outcome, http: reply?.http ?? null, ...(outcome === 'refused' && { error: reply.error }) });
  return outcome;
}

// A refusal before this attempt's first write: logged as a guard catch, so the run log says why nothing ran.
const refuse = (log, stage, refusal, detail = {}) => {
  log.append('guard_catch', { stage, refusal, ...detail });
  return { status: 'refused', refusal, applied: [] };
};

// Runs `ops` in order. `open` maps an op key to an intent a resume found open and not landed: that operation is
// sent under its own intent instead of a new one.
async function run(log, backend, ops, open = new Map()) {
  const applied = [];
  for (const op of ops) {
    const intent = open.get(op.key) ?? log.append('op_intent', intentOf(op)).seq;
    const outcome = await send(log, backend, op, intent);
    if (outcome === 'unknown') return { status: 'interrupted', refusal: 'no_reply', applied, stopped_at: op.key };
    if (outcome === 'refused') return { status: applied.length > 0 ? 'partially_applied' : 'refused', refusal: 'op_refused', applied, stopped_at: op.key };
    applied.push({ key: op.key, outcome });
  }
  return { status: 'applied', applied };
}

// `events` must be every line of `log`, checked again just before the first write (no await lies between that check
// and the first op_intent), so a stale copy, or a second execute or resume in the same process, cannot pass single
// use or miss an outcome an earlier attempt wrote.
const current = (log, events) => requireThat(events.length === log.seq, 'executor: events are not the whole run log');

// Executes the approved `proposal` whose run log is `log`, with `events` the log's events so far. The approval is
// checked first (single use, hashes, expiry, targets), then every effect, and only then does anything write.
export async function execute({ log, events, proposal, backend }) {
  current(log, events);
  const approval = await checkApproval({ events, proposal, backend });
  if (!approval.ok) return refuse(log, 'approval', approval.refusal);
  const planned = await plan(proposal, backend, approval.approval.nonce);
  if (planned.refusal) return refuse(log, 'check', planned.refusal, planned.detail);
  current(log, events);
  return run(log, backend, planned.ops);
}

// Resumes an execution a crash cut short, in the same run log (section 7 decision 2): `log` and `events` come from
// reopenRunLog, `backend` from a simulator reopened on the run's journal, `torn` from both reopens. It writes
// `resume`, then first settles every intent left open: one whose capture is in the backend is logged `reconciled`
// against its own intent, whatever happens next, so a landed write always reaches the log. Then it checks the
// approval as it stood before the first operation, with this proposal's own announced captures shown as their
// intents saved them (beforeOwn), and plans again through that view under the same keys. An open intent whose
// capture never landed is sent under that intent; the rest run as on a first attempt. If the check refuses, each
// open intent still unsent is closed `refused`, never sent, so no intent dangles. An execution that already stopped
// at a refusal stays stopped: going on needs a fresh approval (section 5 decision 9).
export async function resume({ log, events, proposal, backend, torn = {} }) {
  current(log, events);
  const decision = events.find(e => e.type === 'decision');
  requireThat(decision, 'executor: resume needs a run log with a decision');
  log.append('resume', { torn_run_log: torn.runLog ?? null, torn_journal: torn.journal ?? null });
  const intents = events.filter(e => e.type === 'op_intent' && e.seq > decision.seq);
  const done = new Set(events.filter(e => e.type === 'op_outcome').map(e => e.intent));
  const open = new Map();
  for (const intent of intents.filter(e => !done.has(e.seq))) {
    if (await captured(backend, intent)) log.append('op_outcome', { intent: intent.seq, key: intent.key, outcome: 'reconciled', http: null });
    else open.set(intent.key, intent.seq);
  }
  const stop = (refusal, detail) => {
    for (const [key, intent] of open) log.append('op_outcome', { intent, key, outcome: 'refused', http: null, error: { code: 'not_sent', reason: refusal } });
    return refuse(log, 'resume', refusal, detail);
  };
  if (events.some(e => e.type === 'op_outcome' && e.outcome === 'refused')) return stop('stopped_by_refusal');
  const view = beforeOwn(backend, intents);
  const approval = await checkApproval({ events: events.filter(e => e.seq <= decision.seq), proposal, backend: view });
  if (!approval.ok) return stop(approval.refusal);
  const planned = await plan(proposal, view, approval.approval.nonce);
  if (planned.refusal) return stop(planned.refusal, planned.detail);
  const settled = new Set(intents.filter(e => !open.has(e.key)).map(e => e.key));
  return run(log, backend, planned.ops.filter(op => !settled.has(op.key)), open);
}
