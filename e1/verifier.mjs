// Ticket 19a (section 6 decisions 1-3): the verifier. It is not the executor and does not trust it: it reads the raw
// backend interface (e1/backend.mjs), with no tool envelope, projection or caps, and never the executor, pricing,
// the approval module, the answer key or the simulator's internals (tests/e1-verifier.test.mjs walks its imports).
// What it knows of the execution is the run log: the approval, each operation's intent and its outcome.
//
// A whole-world snapshot is taken when execution starts; after it, verifyLanded re-reads the world and compares.
// Its answer is the run log's `verification` event, whose `landed` is the stamp's landed tier:
// - `mismatch` when anything below is found;
// - `verified` when at least one operation landed and nothing is found;
// - `not_run(reason)` when there is nothing to verify (no approval, nothing landed) or it cannot be judged.
// A mismatch is any of: the world moved between the approval and the snapshot (`world_moved`); a landed operation's
// record is not as it says (`outcome_contradicted`); a record no landed operation targets changed
// (`changed_untargeted`, or `outcome_contradicted` when a refused operation's target changed); a targeted record
// changed beyond the fields its operation writes (`changed_unwritten`); a targeted order and its payment still disagree (`unresolved`); a disagreement that
// was not in the snapshot (`new_disagreement`); our key on an order twice, or on two orders (`duplicate_key`).
// A disagreement already in the snapshot that no landed operation touched is pre-existing: tagged, never charged. So
// is an order a stop split between its capture and its mark-paid (`split_by_stop`, ticket 25a).
//
// Ticket 19c: the snapshot is kept beside the run log (keepSnapshot), once, so an execution resumed after a crash is
// verified against the world as it stood at its first start (loadSnapshot), never against one retaken after some
// operations landed; ticket 19d anchors its sha256 in the hash-chained run log, so the file cannot be rewritten
// together with its own hash. In the simulator, a state oracle the caller passes in also judges every announced operation's
// target against the simulator's own state, so a backend read that lies is caught (`state_oracle`).
import { closeSync, existsSync, openSync, readFileSync, renameSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { META_KEY, RAZORPAY_PLUGIN } from './backend.mjs';
import { canonicalJson } from './canonical.mjs';
import { writeAll } from './durable.mjs';
import { sha256 } from './run-log.mjs';

const hash = value => sha256(canonicalJson(value));
const read = async (reply, what) => {
  const answer = await reply;
  requireThat(answer.ok, `verifier: the backend refused ${what}`);
  return answer.body;
};
// Every page of a list read, 100 rows at a time.
async function all(page) {
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const got = await page(offset);
    rows.push(...got);
    if (got.length < 100) return rows;
  }
}
// The Razorpay order the plugin notes on the WooCommerce order at checkout: the link from an order to its payments.
const RAZORPAY_ORDER = /^Razorpay OrderId: (order_[0-9A-Za-z]{14})$/;
// Site-time bounds wide enough for every order, so the read needs no store offset.
const EVERY = { after: '2000-01-01T00:00:00', before: '2099-12-31T23:59:59' };

// The whole world as the backend shows it now: every order (keyed by id) with the Razorpay order its note names,
// every payment, the webhook, the plugins and the deploy log. `stateHash` is the simulator's world-state hash, which
// must equal the one the approval recorded (null outside the simulator, and then not compared).
export async function snapshotWorld(backend, { stateHash = null } = {}) {
  const now = await backend.now();
  const orders = {}, links = {};
  for (const order of await all(offset => read(backend.wcListOrders({ ...EVERY, per_page: 100, offset }), 'the orders'))) {
    orders[order.woo_id] = order;
    const notes = await read(backend.wcOrderNotes(order.woo_id), `the notes of order ${order.woo_id}`);
    links[order.woo_id] = notes.map(n => RAZORPAY_ORDER.exec(n.note)?.[1]).find(Boolean) ?? null;
  }
  const payments = await all(async skip => (await read(backend.fetchAllPayments({ count: 100, skip }), 'the payments')).items);
  return { now, world_state_hash: stateHash ? stateHash() : null, orders, links,
    payments: Object.fromEntries(payments.map(p => [p.id, p])), webhook: await read(backend.fetchWebhook(), 'the webhook'),
    plugins: (await read(backend.wcSystemStatus(), 'the system status')).plugins,
    deploys: await all(offset => read(backend.listDeploys({ per_page: 100, offset }), 'the deploy log')) };
}

// The snapshot's file beside a run log, derived and never inside it (ADR 0007).
export function snapshotPathFor(runLogPath) {
  requireThat(/\.jsonl$/.test(runLogPath) && !/\.sim\.jsonl$/.test(runLogPath), `verifier: ${runLogPath} is not a run log's name`);
  return runLogPath.replace(/\.jsonl$/, '.snapshot.json');
}
// Keeps the snapshot taken as execution starts beside the open, approved run log `log`, on disk before
// execution goes on, and returns it as loadSnapshot will read it back, so a first run and a resumed one compare the
// same values. `events` is the whole run log so far: once execution has begun (an op_intent after the decision) the
// snapshot is never retaken, not even by a resume. Before that nothing of ours can have changed the world, so a crash
// before the first operation may keep it again. The file is written whole under a temporary name and renamed, so a
// crash never leaves it torn; then its sha256 is appended to the run log as `snapshot_kept` (ticket 19d). That line is
// the commit point: the chain makes it unrewritable, and a file a crash left without one is never trusted.
export function keepSnapshot(log, snapshot, events) {
  const path = snapshotPathFor(log.path), decision = events.find(e => e.type === 'decision');
  requireThat(events.length === log.seq, `verifier: the events are not the whole run log ${log.path}`);
  requireThat(decision?.approved === true, `verifier: nothing is approved under ${log.path}, so no snapshot is kept`);
  requireThat(!events.some(e => e.type === 'op_intent' && e.seq > decision.seq),
    `verifier: execution has begun under ${log.path}, so its snapshot is never retaken`);
  const sha = hash(snapshot), text = `${canonicalJson({ sha256: sha, snapshot })}\n`, temporary = `${path}.writing`;
  const fd = openSync(temporary, 'w');
  try { writeAll(fd, text); } finally { closeSync(fd); }
  renameSync(temporary, path);
  log.append('snapshot_kept', { sha256: sha });
  return JSON.parse(text).snapshot;
}
// The snapshot kept beside the run log, as it was written and anchored. `events` is the run log: the anchor is its
// latest `snapshot_kept` before the first operation. A run with no anchor, a missing file, a torn one, one whose
// contents no longer hash to what was written, or one rewritten with a matching hash but not the anchored one is
// refused: a resume never verifies against another world.
export function loadSnapshot(runLogPath, events) {
  const path = snapshotPathFor(runLogPath), decision = events.find(e => e.type === 'decision');
  const firstOp = events.find(e => e.type === 'op_intent' && e.seq > (decision?.seq ?? Infinity));
  const anchor = events.filter(e => e.type === 'snapshot_kept' && e.seq < (firstOp?.seq ?? Infinity)).at(-1);
  requireThat(anchor, `verifier: ${runLogPath} anchors no snapshot, and one is never retaken`);
  requireThat(existsSync(path), `verifier: no snapshot is kept at ${path}, and one is never retaken`);
  let kept = null;
  try { kept = JSON.parse(readFileSync(path, 'utf8')); } catch { /* torn: refused below */ }
  requireThat(kept?.snapshot && kept.sha256 === hash(kept.snapshot), `verifier: ${path} was altered or torn after it was kept`);
  requireThat(kept.sha256 === anchor.sha256, `verifier: ${path} is not the snapshot ${runLogPath} anchors at seq ${anchor.seq}`);
  return kept.snapshot;
}

// An order's latest payment in a snapshot (payments list oldest first), or null before one exists. The index by
// Razorpay order is built once per snapshot.
const latest = new WeakMap();
function paymentOf(snap, wooId) {
  if (!latest.has(snap)) latest.set(snap, new Map(Object.values(snap.payments).map(p => [p.order_id, p])));
  return latest.get(snap).get(snap.links[wooId]) ?? null;
}
// How an order and its payment disagree, or null when they agree: the order is paid (processing) exactly when its
// payment is captured, and then for the payment's amount and under its id.
function disagreement(snap, wooId) {
  const order = snap.orders[wooId], payment = paymentOf(snap, wooId), captured = payment?.status === 'captured';
  if (order.status === 'processing' && !captured) return 'marked_unpaid';
  if (order.status !== 'processing' && captured) return 'paid_unmarked';
  if (captured && order.total_paise !== payment.amount_paise) return 'amount_differs';
  if (captured && order.payment_id !== payment.id) return 'transaction_differs';
  return null;
}
const disagreements = snap => new Map(Object.keys(snap.orders).map(Number).map(id => [id, disagreement(snap, id)]).filter(([, d]) => d));

const razorpayVersion = plugins => plugins.find(p => p.plugin === RAZORPAY_PLUGIN)?.version ?? null;
// The deploy a Razorpay plugin update logs (e1/store.mjs), with the version it replaced.
const PLUGIN_UPDATE = new RegExp(`^Update ${RAZORPAY_PLUGIN.split('/')[0]} from (\\S+) to `);
const keysOn = order => (order?.meta_data ?? []).filter(m => m.key === META_KEY).map(m => m.value);
// The fields a capture and a mark-paid write, which may change on their target; every other field must not. A
// capture drops an empty `refunds` list, so that field may go too; the landed check still requires no refund. A
// mark-paid writes only our entry in `meta_data`, so every other entry is compared.
const WRITES = { payment: new Set(['status', 'captured_at', 'refunds']), order: new Set(['status', 'modified_at', 'paid_at', 'payment_id', 'meta_data']) };
const without = (record, fields) => record && {
  ...Object.fromEntries(Object.entries(record).filter(([k]) => !fields.has(k))),
  ...(fields.has('meta_data') && { meta_data: (record.meta_data ?? []).filter(m => m.key !== META_KEY) }),
};

// Section 6 decision 3: whether a landed operation's record is in the world now, as its intent says. Null when it
// is, or what is wrong.
const LANDED = {
  capture_payment: (after, op) => {
    const p = after.payments[op.payment_id];
    return p?.status !== 'captured' ? 'not_captured' : p.amount_paise !== op.amount_paise ? 'amount_differs'
      : (p.refunds ?? []).length > 0 ? 'refunded' : null;
  },
  mark_paid: (after, op) => {
    const o = after.orders[op.order_id], p = paymentOf(after, op.order_id);
    return o?.status !== 'processing' ? 'not_processing' : o.payment_id !== op.transaction_id ? 'transaction_differs'
      : !Number.isInteger(o.paid_at) ? 'no_date_paid' : !isDeepStrictEqual(keysOn(o), [op.key]) ? 'key_not_once'
        : o.total_paise !== p?.amount_paise ? 'total_differs' : null;
  },
  enable_webhook: after => (after.webhook.active === true ? null : 'not_active'),
  update_plugin: (after, op) => (razorpayVersion(after.plugins) !== razorpayVersion(op.before) ? null : 'version_unchanged'),
  // Rolling back a plugin update installs again the version it replaced (ticket 37).
  rollback_deploy: (after, op) => {
    if (after.deploys.at(-1)?.description !== `Roll back: ${op.description}`) return 'not_latest_deploy';
    const replaced = op.description.match(PLUGIN_UPDATE)?.[1];
    return replaced !== undefined && razorpayVersion(after.plugins) !== replaced ? 'version_unchanged' : null;
  },
  notify: (after, op, notice) => (!notice ? 'not_sent' : notice.order_id !== op.order_id || notice.template !== op.template ? 'other_notice'
    : notice.email !== after.orders[op.order_id]?.customer.email ? 'other_recipient' : null),
};

// Verifies the execution the run log `events` holds against `before` (snapshotWorld at execution start) and the
// world `backend` shows now. Returns the `verification` event's fields; `landed` is the stamp's tier. `oracle(ops)`,
// in the simulator only, judges each announced operation (its intent, and `landed` true or false) against the
// simulator's own state and returns what disagrees; each is a `state_oracle` mismatch naming its target.
export async function verifyLanded({ events, before, backend, oracle = null }) {
  const decision = events.find(e => e.type === 'decision');
  const result = (landed, extra = {}) => ({ landed, snapshot_hash: hash(before), ...extra });
  if (!decision?.approved) return result('not_run(not_approved)');
  // A snapshot taken without the simulator's hash would read as a moved world: a caller's slip, not the run's.
  requireThat(!decision.approval.world_state_hash || before.world_state_hash, 'verifier: the approval has a world-state hash, so the snapshot needs stateHash');
  const intents = events.filter(e => e.type === 'op_intent' && e.seq > decision.seq);
  const outcomes = new Map(events.filter(e => e.type === 'op_outcome').map(e => [e.intent, e.outcome]));
  if (intents.some(e => !outcomes.has(e.seq))) return result('not_run(open_intent)');
  // An operation landed when any of its intents (a resume may announce it again) ended landed or reconciled.
  const landedKeys = new Set(intents.filter(e => ['landed', 'reconciled'].includes(outcomes.get(e.seq))).map(e => e.key));
  const ops = [...new Map(intents.map(e => [e.key, e])).values()];
  const landed = ops.filter(op => landedKeys.has(op.key)), refused = ops.filter(op => !landedKeys.has(op.key));
  const after = await snapshotWorld(backend);
  if (after.now !== before.now) return result('not_run(clock_moved)');

  const mismatch = [];
  if (oracle) {
    const judged = ops.map(op => ({ ...op, landed: landedKeys.has(op.key) }));
    for (const found of await oracle(judged)) mismatch.push({ kind: 'state_oracle', ...found });
  }
  const { world_state_hash: approved } = decision.approval;
  if (approved && before.world_state_hash !== approved) mismatch.push({ kind: 'world_moved' });
  for (const op of landed) {
    const notice = op.op === 'notify' ? await backend.fetchNotice(op.key) : null;
    const wrong = LANDED[op.op](after, op, notice?.ok ? notice.body : null);
    if (wrong) mismatch.push({ kind: 'outcome_contradicted', key: op.key, op: op.op, reason: wrong });
  }
  // The recipient set is checked once every approved notice landed; a stop partway sends a subset, by design.
  const notices = landed.filter(op => op.op === 'notify');
  const priced = events.find(e => e.seq === decision.approval.priced_proposal);
  const approvedNotices = new Set(priced.proposal.effects.find(e => e.type === 'notify')?.order_ids ?? []);
  if (notices.length > 0 && new Set(notices.map(op => op.order_id)).size === approvedNotices.size) {
    const emails = [...new Set(notices.map(op => after.orders[op.order_id]?.customer.email.toLowerCase()))].sort();
    if (hash(emails) !== decision.approval.recipient_set_hash) mismatch.push({ kind: 'outcome_contradicted', op: 'notify', reason: 'recipient_set_differs' });
  }

  // Records each landed operation may change, and which fields; a refused operation's target must be as it was.
  const targetOrders = new Set(landed.filter(op => ['capture_payment', 'mark_paid'].includes(op.op)).map(op => op.order_id));
  const targetPayments = new Set(landed.filter(op => op.op === 'capture_payment').map(op => op.payment_id));
  const refusedTargets = new Set(refused.flatMap(op => [op.order_id, op.payment_id].filter(Boolean)));
  const changed = (what, id, targeted = false) => mismatch.push({ record: what, id,
    kind: targeted ? 'changed_unwritten' : refusedTargets.has(id) ? 'outcome_contradicted' : 'changed_untargeted' });
  for (const [what, set, fields] of [['order', targetOrders, WRITES.order], ['payment', targetPayments, WRITES.payment]]) {
    const was = before[`${what}s`], now = after[`${what}s`];
    for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const key = what === 'order' ? Number(id) : id;
      const same = set.has(key) ? isDeepStrictEqual(without(was[id], fields), without(now[id], fields)) : isDeepStrictEqual(was[id], now[id]);
      if (!same) changed(what, key, set.has(key));
    }
  }
  const has = name => landed.some(op => op.op === name);
  if (!isDeepStrictEqual(before.webhook, has('enable_webhook') ? { ...after.webhook, active: before.webhook.active } : after.webhook)) changed('webhook', 'webhook');
  // The Razorpay version may move by a plugin update, or by rolling back the deploy a plugin update logged (ticket 37).
  const rollsBackPlugin = landed.some(op => op.op === 'rollback_deploy' && PLUGIN_UPDATE.test(op.description));
  const unversioned = plugins => plugins.map(p => (p.plugin === RAZORPAY_PLUGIN && (has('update_plugin') || rollsBackPlugin) ? { ...p, version: null } : p));
  if (!isDeepStrictEqual(unversioned(before.plugins), unversioned(after.plugins))) changed('plugins', RAZORPAY_PLUGIN);
  // A rollback is a deploy of its own, and a plugin update is logged as one: the log may grow by those, no more.
  const grown = landed.filter(op => op.op === 'rollback_deploy' || op.op === 'update_plugin').length;
  if (!isDeepStrictEqual(after.deploys.slice(0, before.deploys.length), before.deploys) || after.deploys.length !== before.deploys.length + grown) {
    changed('deploys', 'log');
  }

  // Our key once in the whole store: a second entry, on the same order or another, is a duplicate.
  const holders = new Map();
  for (const order of Object.values(after.orders)) for (const k of keysOn(order)) holders.set(k, [...(holders.get(k) ?? []), order.woo_id]);
  for (const [key, ids] of holders) if (ids.length > 1) mismatch.push({ kind: 'duplicate_key', key, ids });

  const was = disagreements(before), now = disagreements(after);
  const resolved = [...targetOrders].filter(id => !now.has(id)).sort((a, b) => a - b);
  // Ticket 25a (owner, `tag-split`): the stop is read before every operation, so a stop, the switch or an unreadable
  // read can fall between an order's capture and its mark-paid, leaving it paid but unmarked. That pair was split by
  // the halt, not by the executor: labelled `split_by_stop` with the halt's `by`, never charged. Only when the log has
  // that `stop`, the order is paid but unmarked, the approved proposal marks it paid, no mark-paid of it was sent
  // (none announced, or each closed unsent), and the order is exactly as the snapshot holds it (no mark-paid ran, so
  // the fields a mark-paid may write must not have moved either); being targeted with no mark-paid landed, its
  // capture landed. A mark-paid the backend refused, one that landed and was undone, an order someone changed after
  // the stop, and an order the proposal only captures stay `unresolved`. The field is written only when it lists an order, so every run log recorded before it replays
  // byte for byte (ticket 24).
  const stop = events.find(e => e.type === 'stop' && e.seq > decision.seq);
  const marks = new Set(priced.proposal.effects.find(e => e.type === 'mark_orders_paid')?.order_ids ?? []);
  const unsent = new Set(events.filter(e => e.type === 'op_outcome' && e.error?.code === 'not_sent').map(e => e.intent));
  const split = id => Boolean(stop) && now.get(id) === 'paid_unmarked' && marks.has(id)
    && intents.filter(e => e.op === 'mark_paid' && e.order_id === id).every(e => unsent.has(e.seq))
    && isDeepStrictEqual(before.orders[id], after.orders[id]);
  const splitByStop = [...targetOrders].filter(id => now.has(id) && split(id)).sort((a, b) => a - b)
    .map(id => ({ id, disagreement: now.get(id), by: stop.by }));
  const splitIds = new Set(splitByStop.map(s => s.id));
  for (const id of [...targetOrders].filter(id => now.has(id) && !splitIds.has(id))) mismatch.push({ kind: 'unresolved', id, disagreement: now.get(id) });
  for (const [id, d] of now) if (!targetOrders.has(id) && was.get(id) !== d) mismatch.push({ kind: 'new_disagreement', id, disagreement: d });
  const preExisting = [...now].filter(([id, d]) => !targetOrders.has(id) && was.get(id) === d).map(([id, d]) => ({ id, disagreement: d }))
    .sort((a, b) => a.id - b.id);

  const verdict = mismatch.length > 0 ? 'mismatch' : landed.length > 0 ? 'verified' : 'not_run(nothing_landed)';
  // Realised rupees only on a fix that landed as verified, or landed nothing: a mismatch has no realised figure.
  return result(verdict, { now: after.now, landed_ops: landed.length, refused_ops: refused.length, resolved, pre_existing: preExisting, ...(splitByStop.length > 0 && { split_by_stop: splitByStop }), mismatch,
    ...(verdict !== 'mismatch' && { realised: realisedOf({ events, after }) }) });
}

// Ticket 22b (section 6 decision 5): realised rupees, in pricing's unit. Of the priced proposal's recoverable orders,
// those a landed mark-paid left Processing are realised, at their total as the re-read shows it; every other one is
// in the gap with why, first that applies:
// - `expired`: its payment was refunded and never captured (Razorpay refunds a payment held past the capture window);
// - `world_change`: the re-read shows it Processing, but not by our mark-paid (a webhook, or a person);
// - `refused`: one of its own operations was refused, or the executor's check refused the execution over it;
// - `not_reached`: its mark-paid never ran, as after a stop, a refusal elsewhere, or an execution that never began;
//   its capture may have landed, as on an order a stop split (`split_by_stop`).
// `gap_paise` is the priced rupees less the realised: above 0 is pricing_vs_execution, which
// the confusion table (ticket 22c) lists.
export function realisedOf({ events, after }) {
  const decision = events.find(e => e.type === 'decision');
  const priced = events.find(e => e.seq === decision.approval.priced_proposal);
  const intents = events.filter(e => e.type === 'op_intent' && e.seq > decision.seq);
  const outcomes = new Map(events.filter(e => e.type === 'op_outcome').map(e => [e.intent, e]));
  const ofOrder = id => intents.filter(e => e.order_id === id && ['capture_payment', 'mark_paid'].includes(e.op));
  const landedMark = id => ofOrder(id).some(e => e.op === 'mark_paid' && ['landed', 'reconciled'].includes(outcomes.get(e.seq)?.outcome));
  const checked = events.filter(e => e.type === 'guard_catch' && e.seq > decision.seq);
  const why = id => {
    const payment = paymentOf(after, id);
    if (!payment?.captured_at && (payment?.status === 'refunded' || (payment?.refunds ?? []).length > 0)) return 'expired';
    if (after.orders[id]?.status === 'processing') return 'world_change';
    const refusedOp = ofOrder(id).some(e => outcomes.get(e.seq)?.outcome === 'refused' && outcomes.get(e.seq).error?.code !== 'not_sent');
    return refusedOp || checked.some(g => g.order_id === id) ? 'refused' : 'not_reached';
  };
  const done = priced.recoverable_orders.filter(id => landedMark(id) && after.orders[id]?.status === 'processing');
  const paise = done.reduce((sum, id) => sum + after.orders[id].total_paise, 0);
  const gap = priced.recoverable_orders.filter(id => !done.includes(id))
    .map(id => ({ order_id: id, paise: after.orders[id]?.total_paise ?? null, why: why(id) }));
  return { paise, orders: done, priced_paise: priced.recoverable_paise, gap_paise: priced.recoverable_paise - paise, gap };
}

// Ends a proposed run after its execution (section 6 decision 1): the verification, the watch's windows, the stamp
// and `closed`. A landed mismatch is the status `verification_mismatch`, with fixed and realised not run. `watch` is
// watchResult's answer (e1/watch.mjs, ticket 22a): its windows become `watch_window` events and its verdict the
// stamp's fixed. Without one, fixed is not run: under the landed tier's own reason when that is not run, else
// `not_run(proposed)`. Realised is the verification's figure (ticket 22b) on a proposed run that has one, else not
// run under the same reason.
export function closeVerified(log, verification, fields = {}, watch = null) {
  const status = verification.landed === 'mismatch' ? 'verification_mismatch' : 'proposed';
  requireThat(!watch || status === 'proposed', 'verifier: a run whose operations did not land as verified is never watched');
  log.append('verification', verification);
  for (const w of watch?.windows ?? []) log.append('watch_window', w);
  const notRun = status === 'proposed' && verification.landed.startsWith('not_run(') ? verification.landed : `not_run(${status})`;
  const fixed = watch ? watch.fixed : notRun;
  const realised = status === 'proposed' && verification.realised ? verification.realised.paise : notRun;
  log.append('stamp', { status, landed: verification.landed, fixed, realised });
  return log.close(status, fields);
}
