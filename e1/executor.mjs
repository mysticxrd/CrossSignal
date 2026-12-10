// Ticket 18: the executor applies an approved proposal once (spec section 1 step 6; section 5 decisions 5 and 9;
// section 6 item 6; section 7 decisions 1-2). It checks every effect it can by reading before its first write, then applies the
// operations in the fixed order (plugin and deploy, then the webhook, then each order's capture and mark-paid, then
// the notices), each under an idempotency key with an `op_intent` line on disk before the backend call and an
// `op_outcome` line after it. Before every operation it reads the stop and the global switch (e1/controls.mjs). It
// stops at the first refusal or stop and undoes nothing. After a crash, resume() re-reads the backend (the simulator
// rebuilt from its journal, F1) and logs an operation that already landed as `reconciled`, never sending it again.
import { isDeepStrictEqual } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { checkApproval } from './approval.mjs';
import { META_KEY, RAZORPAY_PLUGIN } from './backend.mjs';
import { readControls, requireControls } from './controls.mjs';
import { sha256 } from './run-log.mjs';
import { paymentOf } from './tools/pricing.mjs';

export { META_KEY };
const ownKey = order => order.meta_data?.find(m => m.key === META_KEY)?.value ?? null;

// The key names one operation under one approval: the same proposal, approval and target give the same key on every
// attempt, so a resume finds the operation it announced, and a stub-model replay writes the same bytes.
export const opKey = (nonce, op, target) => `op_${sha256(`${nonce}|${op}|${target}`).slice(0, 32)}`;

// A read's body, or null when the backend refused it: a landed check reads that as not found, and plan as a refusal.
const body = async reply => {
  const answer = await reply;
  return answer.ok ? answer.body : null;
};
const razorpayVersion = plugins => plugins.find(p => p.plugin === RAZORPAY_PLUGIN)?.version ?? null;
// The deploy log, oldest first, every page of it, or null if a page was refused.
async function allDeploys(backend) {
  const all = [];
  for (let offset = 0; ; offset += 100) {
    const page = await body(backend.listDeploys({ per_page: 100, offset }));
    if (!page) return null;
    all.push(...page);
    if (page.length < 100) return all;
  }
}
// A rollback is a deploy of its own that names the deploy it undoes.
const rollbackOf = (deploys, op) => deploys?.find(d => d.id > op.before.id && d.description === `Roll back: ${op.description}`);
// A plugin update is logged as a deploy too (e1/store.mjs): ours is the one from the version it replaced.
const updatedFrom = (d, plugins) => d.description.startsWith(`Update ${RAZORPAY_PLUGIN.split('/')[0]} from ${razorpayVersion(plugins)} to `);

// Whether what an operation writes is in the backend now. The re-read is the only proof an operation landed when its
// reply was lost: a capture by its payment's status and amount (Razorpay capture has no idempotency key; its fix for
// a repeat is to fetch the payment), a mark-paid by our key on the order, a plugin update by a version other than
// the one it replaced, a rollback by its deploy, a notice by its key in the notice store. The webhook's flag proves
// an enable only if it was off before: a webhook still active then (its cause not yet begun) shows nothing, and the
// enable, which changes nothing when repeated, is sent again.
const LANDED = {
  capture_payment: async (backend, op) => {
    const reply = await backend.fetchPayment(op.payment_id);
    return reply.ok && reply.body.status === 'captured' && reply.body.amount_paise === op.amount_paise;
  },
  mark_paid: async (backend, op) => {
    const reply = await backend.wcGetOrder(op.order_id);
    return reply.ok && reply.body.status === 'processing' && ownKey(reply.body) === op.key;
  },
  update_plugin: async (backend, op) => {
    const reply = await backend.wcSystemStatus();
    return reply.ok && razorpayVersion(reply.body.plugins) !== razorpayVersion(op.before);
  },
  rollback_deploy: async (backend, op) => rollbackOf(await allDeploys(backend), op) !== undefined,
  enable_webhook: async (backend, op) => {
    const reply = await backend.fetchWebhook();
    return op.before.active === false && reply.ok && reply.body.active === true;
  },
  notify: async (backend, op) => (await backend.fetchNotice(op.key)).ok,
};
const landed = (backend, op) => LANDED[op.op](backend, op);

// A view of the backend as it stood before this proposal's own operations: each payment a capture intent announced
// that now shows captured, and each order our mark-paid PUT made, shows the record that intent saved from before it. A resume checks the approval through it, so the targets count as unchanged when the only change is
// what this proposal's landed operations made (section 6 item 6), and a write nobody announced still refuses as
// `targets_changed`. An order shows its saved record only while it is exactly what our PUT made of that record: a
// later edit that kept our key (any PUT without `meta_data` keeps it) differs, so the order shows as it is and the
// check refuses.
const WRITTEN = new Set(['status', 'modified_at', 'paid_at', 'payment_id', 'meta_data']);
const unwritten = o => Object.fromEntries(Object.entries(o).filter(([k]) => !WRITTEN.has(k)));
const ourPut = (o, mark) => o.status === 'processing' && o.payment_id === mark.transaction_id
  && isDeepStrictEqual(o.meta_data, [...(mark.before.meta_data ?? []).filter(m => m.key !== META_KEY), { key: META_KEY, value: mark.key }])
  && isDeepStrictEqual(unwritten(o), unwritten(mark.before));
// The config writes follow the same rule: the plugins show their saved list while only the Razorpay plugin's version
// moved, the webhook its saved record while only `active` turned on, and the deploy log leaves out our rollback and
// the deploy our plugin update logged.
const withoutRazorpayVersion = plugins => plugins.map(p => (p.plugin === RAZORPAY_PLUGIN ? { ...p, version: null } : p));
function beforeOwn(backend, intents) {
  const of = op => new Map(intents.filter(e => e.op === op).map(e => [e.op === 'mark_paid' ? e.order_id : e.payment_id, e]));
  const captures = of('capture_payment'), marks = of('mark_paid');
  const plugin = intents.find(e => e.op === 'update_plugin'), webhook = intents.find(e => e.op === 'enable_webhook');
  const rollback = intents.find(e => e.op === 'rollback_deploy');
  const undo = p => (captures.has(p.id) && p.status === 'captured' ? captures.get(p.id).before : p);
  const unmark = o => (marks.has(o.woo_id) && ourPut(o, marks.get(o.woo_id)) ? marks.get(o.woo_id).before : o);
  const unupdate = s => (plugin && razorpayVersion(s.plugins) !== razorpayVersion(plugin.before)
    && isDeepStrictEqual(withoutRazorpayVersion(s.plugins), withoutRazorpayVersion(plugin.before)) ? { ...s, plugins: plugin.before } : s);
  const unenable = w => (webhook && isDeepStrictEqual(w, { ...webhook.before, active: true }) ? webhook.before : w);
  const unroll = page => page.filter(d => !(rollback && d === rollbackOf(page, rollback)) && !(plugin && updatedFrom(d, plugin.before)));
  const mapReply = (reply, f) => (reply.ok ? { ...reply, body: f(reply.body) } : reply);
  return Object.freeze({ ...backend,
    fetchPayment: async id => mapReply(await backend.fetchPayment(id), undo),
    fetchOrderPayments: async id => mapReply(await backend.fetchOrderPayments(id), b => ({ ...b, items: b.items.map(undo) })),
    wcGetOrder: async id => mapReply(await backend.wcGetOrder(id), unmark),
    wcSystemStatus: async () => mapReply(await backend.wcSystemStatus(), unupdate),
    fetchWebhook: async () => mapReply(await backend.fetchWebhook(), unenable),
    listDeploys: async query => mapReply(await backend.listDeploys(query), unroll) });
}

// Every operation the proposal makes, in the fixed order, or the first effect that cannot run. Reads only. Each
// operation saves its target as it stood (`before`), which its intent carries for a resume (beforeOwn).
// - A capture target whose payment is already captured needs no operation (the late authorization's
//   pending-but-captured orders); any status but authorized or captured refuses the whole proposal. A capture it
//   does make needs a mark-paid on the same order after it, or the whole proposal refuses `capture_without_mark_paid`.
// - A mark-paid target already processing needs no operation. Otherwise its payment must be captured already or by
//   this proposal's capture just before it (section 5 decision 7), or the whole proposal refuses `not_captured`.
//   The transaction id is that payment's id, as the plugin writes it.
// - The config writes come first, plugin and deploy, then the webhook; a rollback must name a deploy in the log, or
//   the whole proposal refuses `no_such_deploy`. Each is sent even if it looks done, and its re-read settles it.
//   Whether the backend accepts a config write is known only when it is sent: one it refuses stops the run there,
//   after any config write before it and before every order operation.
// - Notices come last, one per targeted order in id order.
async function plan(proposal, backend, nonce) {
  const types = proposal.effects.map(e => e.type);
  requireThat(new Set(types).size === types.length, 'executor: a proposal names each effect type once');
  const effect = type => proposal.effects.find(e => e.type === type);
  const targets = type => new Set(effect(type)?.order_ids ?? []);
  const capture = targets('capture_payments'), markPaid = targets('mark_orders_paid');
  const ops = [];
  if (effect('update_plugin')) {
    const status = await body(backend.wcSystemStatus());
    if (!status) return { refusal: 'read_refused', detail: { read: 'system_status' } };
    ops.push({ op: 'update_plugin', effect: 'update_plugin', plugin: RAZORPAY_PLUGIN, key: opKey(nonce, 'update_plugin', RAZORPAY_PLUGIN),
      before: status.plugins });
  }
  if (effect('rollback_deploy')) {
    const { deploy_id } = effect('rollback_deploy'), deploys = await allDeploys(backend);
    if (!deploys) return { refusal: 'read_refused', detail: { read: 'deploys' } };
    const target = deploys.find(d => d.id === deploy_id);
    if (!target) return { refusal: 'no_such_deploy', detail: { deploy_id } };
    ops.push({ op: 'rollback_deploy', effect: 'rollback_deploy', deploy_id, description: target.description,
      key: opKey(nonce, 'rollback_deploy', deploy_id), before: deploys.at(-1) });
  }
  if (effect('enable_webhook')) {
    const webhook = await body(backend.fetchWebhook());
    if (!webhook) return { refusal: 'read_refused', detail: { read: 'webhook' } };
    ops.push({ op: 'enable_webhook', effect: 'enable_webhook', key: opKey(nonce, 'enable_webhook', 'webhook'), before: webhook });
  }
  for (const order_id of [...new Set([...capture, ...markPaid])].sort((a, b) => a - b)) {
    const payment = await paymentOf(backend, order_id);
    const capturing = capture.has(order_id) && payment?.status !== 'captured';
    if (capturing && payment?.status !== 'authorized') return { refusal: 'not_capturable', detail: { order_id, payment_status: payment?.status ?? null } };
    if (!capturing && !markPaid.has(order_id)) continue;
    const order = await backend.wcGetOrder(order_id);
    requireThat(order.ok, `executor: the backend refused order ${order_id}`);
    const marking = markPaid.has(order_id) && order.body.status !== 'processing';
    // A capture takes the customer's money, so it runs only when this proposal's mark-paid then puts that order right.
    // Not a capture with no mark-paid behind it (the order stays Failed with its money taken), nor one on an order
    // already processing, whose mark-paid is skipped: under the plugin's "Authorize" action the merchant captures a
    // paid order's payment when packing it (development batch 1 proposed both, on dev-05 and dev-06).
    if (capturing && !marking) {
      return { refusal: 'capture_without_mark_paid', detail: { order_id, order_status: order.body.status, in_mark_paid: markPaid.has(order_id) } };
    }
    if (capturing) {
      ops.push({ op: 'capture_payment', effect: 'capture_payments', order_id, payment_id: payment.id,
        amount_paise: payment.amount_paise, key: opKey(nonce, 'capture_payment', payment.id), before: payment });
    }
    if (!marking) continue;
    if (!capturing && payment?.status !== 'captured') return { refusal: 'not_captured', detail: { order_id, payment_status: payment?.status ?? null } };
    ops.push({ op: 'mark_paid', effect: 'mark_orders_paid', order_id, transaction_id: payment.id,
      key: opKey(nonce, 'mark_paid', order_id), before: order.body });
  }
  for (const order_id of [...targets('notify')].sort((a, b) => a - b)) {
    ops.push({ op: 'notify', effect: 'notify', order_id, template: effect('notify').template, key: opKey(nonce, 'notify', order_id) });
  }
  return { ops };
}

// The intent names the operation and saves its target as it stood, which a resume needs (beforeOwn); each field is
// listed, so nothing reaches the run log by being added to a planned operation.
const FIELDS = {
  capture_payment: ['order_id', 'payment_id', 'amount_paise', 'before'],
  mark_paid: ['order_id', 'transaction_id', 'before'],
  update_plugin: ['plugin', 'before'],
  rollback_deploy: ['deploy_id', 'description', 'before'],
  enable_webhook: ['before'],
  notify: ['order_id', 'template'],
};
const intentOf = op => Object.fromEntries(['key', 'op', 'effect', ...FIELDS[op.op]].map(f => [f, op[f]]));

// The backend call an operation makes: Razorpay's capture, WooCommerce's PUT with our key in `meta_data` (section 6
// item 6: one PUT, the note an echo WooCommerce writes), a config write, or a notice under our key.
const CALLS = {
  capture_payment: (backend, op) => backend.capturePayment({ payment_id: op.payment_id, amount_paise: op.amount_paise }),
  mark_paid: (backend, op) => backend.wcUpdateOrder(op.order_id, { status: 'processing', transaction_id: op.transaction_id, meta_data: [{ key: META_KEY, value: op.key }] }),
  update_plugin: (backend, op) => backend.wcUpdatePlugin(op.plugin),
  rollback_deploy: (backend, op) => backend.rollbackDeploy(op.deploy_id),
  enable_webhook: backend => backend.enableWebhook(),
  notify: (backend, op) => backend.sendNotice({ key: op.key, order_id: op.order_id, template: op.template }),
};
const call = (backend, op) => CALLS[op.op](backend, op);

// Sends one announced operation and writes its outcome. A 200 has landed. Anything else re-reads before deciding
// (section 6 item 6): found landed it is `reconciled`, the rule for "already captured" with our intent pending. A
// definite refusal (4xx) not found landed is `refused`. An ambiguous result (section 6: a timeout, a reset after
// sending, a 5xx) not found landed is unknown, since the write may still land: it gets no outcome, the intent stays
// open, and execution stops for a resume to re-read it. Eval runs never retry.
async function send(log, backend, op, intent) {
  let reply;
  try { reply = await call(backend, op); } catch { reply = null; }
  const ambiguous = !reply || !(reply.http < 500);
  const outcome = reply?.ok ? 'landed' : await landed(backend, op) ? 'reconciled' : ambiguous ? 'unknown' : 'refused';
  if (outcome === 'unknown') return outcome;
  log.append('op_outcome', { intent, key: op.key, outcome, http: reply?.http ?? null, ...(outcome === 'refused' && { error: reply.error }) });
  return outcome;
}

// Closes intents a resume found open and never sent, as `refused` with the reason nothing was sent.
const closeUnsent = (log, unsent, reason) => {
  for (const [key, intent] of unsent) log.append('op_outcome', { intent, key, outcome: 'refused', http: null, error: { code: 'not_sent', reason } });
};

// A refusal before this attempt's first write: logged as a guard catch, so the run log says why nothing ran.
const refuse = (log, stage, refusal, detail = {}) => {
  log.append('guard_catch', { stage, refusal, ...detail });
  return { status: 'refused', refusal, applied: [] };
};

// Runs `ops` in order. Before each one it reads the controls (section 5 decision 9): a stop, the switch or an
// unreadable read writes `stop`, naming the operation it came before, and sends nothing more; what landed stays, so
// the proposal is partially applied once anything has. An execution with nothing to send and nothing sent before
// reads them once too, its `stop` naming no operation, so it never reports `applied` with the switch on. A resume
// whose operations all landed before it has nothing a stop could halt, so it reads nothing and reports `applied`.
// `open` maps an op key to an intent a resume found open and not landed: that operation is sent under its own
// intent instead of a new one. Every way out but an unknown result closes the open intents still unsent as
// `refused`, never sent, so no intent dangles: after a stop, after a refusal, and, when the run finishes, those the
// plan no longer makes. The line that says why goes first (`stop`, or the refused operation's own outcome), so a
// crash between it and the closures leaves a log the next resume reads for the same reason. An unknown result leaves
// them open for the next resume to settle.
// `earlier` holds what a resumed execution applied before it. `fresh` runs once, after the first read of the
// controls and before anything is written, with no await between.
async function run(log, backend, ops, controls, { open = new Map(), earlier = [], fresh = () => {} } = {}) {
  const applied = [...earlier], unsent = new Map(open);
  let first = true;
  // Acts on what a controls read said. It is synchronous and runs straight after the read's await, so nothing
  // yields between `fresh` and the first line written after it, a stop or an intent.
  const stopAt = (halt, before) => {
    if (first) { first = false; fresh(); }
    if (!halt) return null;
    log.append('stop', { by: halt, before, applied: applied.length });
    closeUnsent(log, unsent, 'stopped');
    return { status: applied.length > 0 ? 'partially_applied' : 'stopped', refusal: 'stopped', halt, applied, stopped_at: before };
  };
  if (ops.length === 0 && applied.length === 0) {
    const stopped = stopAt((await readControls(controls)).halt, null);
    if (stopped) return stopped;
  }
  for (const op of ops) {
    const stopped = stopAt((await readControls(controls)).halt, op.key);
    if (stopped) return stopped;
    unsent.delete(op.key);
    const intent = open.get(op.key) ?? log.append('op_intent', intentOf(op)).seq;
    const outcome = await send(log, backend, op, intent);
    if (outcome === 'unknown') return { status: 'interrupted', refusal: 'no_reply', applied, stopped_at: op.key };
    if (outcome === 'refused') {
      closeUnsent(log, unsent, 'op_refused');
      return { status: applied.length > 0 ? 'partially_applied' : 'refused', refusal: 'op_refused', applied, stopped_at: op.key };
    }
    applied.push({ key: op.key, outcome });
  }
  closeUnsent(log, unsent, 'not_planned');
  return { status: 'applied', applied };
}

// `events` must be every line of `log`, checked again just before the first write (no await lies between that check
// and the first op_intent or stop), so a stale copy, or a second execute or resume in the same process, cannot pass single
// use or miss an outcome an earlier attempt wrote.
const current = (log, events) => requireThat(events.length === log.seq, 'executor: events are not the whole run log');

// Executes the approved `proposal` whose run log is `log`, with `events` the log's events so far. The approval is
// checked first (single use, hashes, expiry, targets), then every effect, and only then does anything write.
// `controls` (e1/controls.mjs) holds the stop and the switch, read before every operation.
export async function execute({ log, events, proposal, backend, controls }) {
  requireControls(controls);
  current(log, events);
  const approval = await checkApproval({ events, proposal, backend });
  if (!approval.ok) return refuse(log, 'approval', approval.refusal);
  const planned = await plan(proposal, backend, approval.approval.nonce);
  if (planned.refusal) return refuse(log, 'check', planned.refusal, planned.detail);
  return run(log, backend, planned.ops, controls, { fresh: () => current(log, events) });
}

// Resumes an execution a crash cut short, in the same run log (section 7 decision 2): `log` and `events` come from
// reopenRunLog, `backend` from a simulator reopened on the run's journal, `torn` from both reopens. It writes
// `resume`, then first settles every intent left open: one whose write is in the backend is logged `reconciled`
// against its own intent, whatever happens next, so a landed write always reaches the log. Then it checks the
// approval as it stood before the first operation, with this proposal's own announced writes shown as their
// intents saved them (beforeOwn), and plans again through that view under the same keys. An open intent whose
// write never landed is sent under that intent; the rest run as on a first attempt. If the check refuses, each
// open intent still unsent is closed `refused`, never sent, so no intent dangles. An execution that already stopped,
// by a person's stop, the switch, a refusal or an earlier resume's refusal, stays stopped: going on needs a fresh approval over the remaining
// targets (section 5 decision 9). A crash is not a stop, so it resumes under the same approval, still reading the
// controls before every operation.
export async function resume({ log, events, proposal, backend, controls, torn = {} }) {
  requireControls(controls);
  current(log, events);
  const decision = events.find(e => e.type === 'decision');
  requireThat(decision, 'executor: resume needs a run log with a decision');
  log.append('resume', { torn_run_log: torn.runLog ?? null, torn_journal: torn.journal ?? null });
  const intents = events.filter(e => e.type === 'op_intent' && e.seq > decision.seq);
  const done = new Set(events.filter(e => e.type === 'op_outcome').map(e => e.intent));
  const open = new Map();
  for (const intent of intents.filter(e => !done.has(e.seq))) {
    if (await landed(backend, intent)) log.append('op_outcome', { intent: intent.seq, key: intent.key, outcome: 'reconciled', http: null });
    else open.set(intent.key, intent.seq);
  }
  // The refusal is written before the closures, as run() writes `stop` before its own (see there).
  const stop = (refusal, detail) => {
    const refused = refuse(log, 'resume', refusal, detail);
    closeUnsent(log, open, refusal);
    return refused;
  };
  // A refusal ends an execution as a stop does: a `stop` line, an earlier resume's refusal (its `guard_catch`, written
  // before its closures, so a crash between them still finds it, under its own reason), or an operation the backend
  // refused. An intent closed as never sent is not a refusal of its own: it follows one of these, or names an
  // operation the plan no longer makes (`not_planned`, written as a run finishes applied).
  const notSent = new Set(events.filter(e => e.type === 'op_outcome' && e.error?.code === 'not_sent').map(e => e.intent));
  if (events.some(e => e.type === 'stop' && e.seq > decision.seq)) return stop('stopped');
  const refusedResume = events.find(e => e.type === 'guard_catch' && e.stage === 'resume' && e.seq > decision.seq);
  if (refusedResume) return stop(refusedResume.refusal);
  if (events.some(e => e.type === 'op_outcome' && e.outcome === 'refused' && !notSent.has(e.intent))) return stop('stopped_by_refusal');
  const view = beforeOwn(backend, intents);
  const approval = await checkApproval({ events: events.filter(e => e.seq <= decision.seq), proposal, backend: view });
  if (!approval.ok) return stop(approval.refusal);
  const planned = await plan(proposal, view, approval.approval.nonce);
  if (planned.refusal) return stop(planned.refusal, planned.detail);
  // What landed before this resume, or was reconciled by it, counts as applied, so a stop or refusal now still
  // reports the proposal partially applied.
  const outcomes = new Map(events.filter(e => e.type === 'op_outcome').map(e => [e.intent, e.outcome]));
  const earlier = intents.filter(e => !open.has(e.key) && !notSent.has(e.seq)).map(e => ({ key: e.key, outcome: outcomes.get(e.seq) ?? 'reconciled' }));
  const settled = new Set(earlier.map(e => e.key));
  return run(log, backend, planned.ops.filter(op => !settled.has(op.key)), controls, { open, earlier });
}
