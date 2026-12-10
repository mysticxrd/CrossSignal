// The E1 simulator (ticket 07, spec fix F1): the world in memory behind the backend interface. Each landed write
// is saved to the run's own journal, and fsynced, before the simulator replies; a restarted simulator rebuilds its
// world from the built world (version + seed) plus that journal, never from the run log. So an operation that
// landed before a crash is still there afterwards, as it would be at Razorpay, and a repeat meets the real
// backend's answer instead of a second write.
import { createHash } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { resolve } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { openAnalytics } from './analytics.mjs';
import { META_KEY, RAZORPAY_PLUGIN, TEMPLATES, asBackend } from './backend.mjs';
import { canonicalJson } from './canonical.mjs';
import { cutTornTail, readAll, writeAll } from './durable.mjs';
import { openStore } from './store.mjs';
import { paymentEvents, webhookTimeline } from './webhook.mjs';
import { razorpayId, worldHash } from './world.mjs';

const JOURNAL = /\.sim\.jsonl$/;
// The journal sits beside the run log under its own name, which is the only name openSimulator accepts.
export function journalPathFor(runLogPath) {
  requireThat(/\.jsonl$/.test(runLogPath) && !JOURNAL.test(runLogPath), `simulator: ${runLogPath} is not a run log's name`);
  return runLogPath.replace(/\.jsonl$/, '.sim.jsonl');
}
// One open simulator per journal in this process; the run log's lock already admits one process per run.
const openJournals = new Set();

const refusal = (description, field) =>
  ({ ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description, ...(field && { field }) } });
const NOT_MODELLED = { ok: false, http: 400, error: { code: 'not_modelled', description: 'The simulator shows this change only as the fix for the case\'s cause' } };
// The release the Razorpay plugin's update installs (world.mjs names 4.8.10 as the release WooCommerce 10.6.2 is
// tested with).
const LATEST_RAZORPAY = '4.8.10';

// Each write: `check` returns a refusal or null and changes nothing; `apply` changes the state ({ payments, store })
// and returns the record. Replay runs the same pair over the journal, so a restart cannot apply a write differently.
const WRITES = {
  // Razorpay capture, judged as of the write's clock `at`, as reads are: the amount must equal the authorized
  // amount, and a second capture is refused.
  capture_payment: {
    check: ({ payments }, { payment_id, amount_paise, at }) => {
      const stored = payments.get(payment_id);
      if (!(stored?.created_at <= at)) return refusal('The id provided does not exist', 'payment_id');
      const payment = asOf(stored, at);
      if (payment.captured_at !== undefined) return refusal('This payment is already either captured or voided');
      if (payment.status !== 'authorized') return refusal('Only an authorized payment can be captured');
      if (amount_paise !== payment.amount_paise) return refusal('Capture amount must be equal to the amount authorized', 'amount');
      return null;
    },
    // A payment the world never captures can only be refunded by the capture window's auto-refund, still ahead of
    // `at` (check); the capture cancels it, as at Razorpay. A later capture's refunds are the merchant's and stay.
    apply: ({ payments }, { payment_id, at }) => {
      const payment = payments.get(payment_id);
      if (payment.captured_at === undefined) delete payment.refunds;
      return Object.assign(payment, { status: 'captured', captured_at: at });
    },
  },
  // WooCommerce's order update (e1/store.mjs updateOrder), which marks an order paid.
  update_order: {
    check: ({ store }, { order_id, at, ...body }) => store.checkUpdate(order_id, body, at),
    apply: ({ store }, { order_id, at, ...body }) => store.applyUpdate(order_id, body, at),
  },
  // Config writes (ticket 18c). The world can show a config change only as the fix that stops the case's cause
  // (case.mjs FIXES, F7): that fix rebuilds the case with it from the landing second. Any other plugin update or
  // rollback has no world to show it in and is refused `not_modelled`, a limit of the simulator, not the backend's.
  // A fix is built in the check, before the write is journalled, so a fix the world cannot build refuses or throws
  // with nothing written (state.prepareFix). WordPress's plugin update installs the latest release.
  update_plugin: {
    check: (s, { plugin, at }) => (plugin !== RAZORPAY_PLUGIN ? refusal('No plugin with that file is installed', 'plugin')
      : s.injection?.cause?.kind !== 'plugin_670' || at < s.injection.cause.starts_at ? NOT_MODELLED
        : s.injection.fix?.effect === 'update_plugin' ? refusal('The plugin is already at its latest version')
          : s.injection.fix ? NOT_MODELLED : s.prepareFix({ effect: 'update_plugin', at, version: LATEST_RAZORPAY })),
    apply: (s, { plugin, at }) => {
      s.refix({ effect: 'update_plugin', at, version: LATEST_RAZORPAY });
      return { plugin, version: LATEST_RAZORPAY };
    },
  },
  // A rollback is a deploy of its own (e1/store.mjs), of the deploy the case's cause made (store causeDeploy): a bad
  // deploy's, or the update that installed #670's plugin version (ticket 37), as case.mjs FIXES lists them. The world
  // holds one fix, so once the cause is stopped the other of #670's two fixes has no world either.
  rollback_deploy: {
    check: (s, { deploy_id, at }) => {
      const deploy = s.store.deploy(deploy_id, at), fix = s.injection?.fix;
      if (!deploy) return refusal('No deploy with that id', 'deploy_id');
      if (deploy.id !== s.store.causeDeploy()?.id) return NOT_MODELLED;
      return fix?.effect === 'rollback_deploy' ? refusal('That deploy is already rolled back') : fix ? NOT_MODELLED
        : s.prepareFix({ effect: 'rollback_deploy', at });
    },
    apply: (s, { deploy_id, at }) => {
      s.refix({ effect: 'rollback_deploy', at });
      return { deploy_id, rolled_back_at: at };
    },
  },
  // Razorpay's webhook edit with active: true. Enabling a webhook that is already enabled, or enabled again by an
  // earlier fix, changes nothing, as at Razorpay; once the case's cause has begun, it is the fix.
  enable_webhook: {
    check: (s, { at }) => (fixesWebhook(s, at) ? s.prepareFix({ effect: 'enable_webhook', at }) : null),
    apply: (s, { at }) => {
      if (fixesWebhook(s, at)) s.refix({ effect: 'enable_webhook', at });
      return { ...s.version.webhook, active: true };
    },
  },
  // The notice store: one customer update per key, to the order's billing email, which code fills (section 5
  // decision 10); a repeated key is refused, so a notice is never sent twice.
  send_notice: {
    check: (s, { key, order_id, template, at }) => {
      if (!(typeof key === 'string' && key.length > 0)) return refusal('key is required', 'key');
      if (!TEMPLATES.includes(template)) return refusal(`template must be one of ${TEMPLATES.join(', ')}`, 'template');
      if (!s.store.getOrder(order_id, at).ok) return refusal('The id provided does not exist', 'order_id');
      return s.notices.has(key) ? { ok: false, http: 409, error: { code: 'DUPLICATE_KEY', description: 'A notice with this key was already sent' } } : null;
    },
    apply: (s, { key, order_id, template, at }) => {
      const notice = { key, order_id, template, email: s.store.getOrder(order_id, at).body.customer.email, sent_at: at };
      s.notices.set(key, notice);
      return notice;
    },
  },
};
// The writes on orders and payments: a fix rebuilds the world under them, so they are applied again over it.
const fixesWebhook = (s, at) => s.injection?.cause?.kind === 'webhook_disabled' && !s.injection.fix && at >= s.injection.cause.starts_at;
const ON_ORDERS = new Set(['capture_payment', 'update_order']);

// Reads answer as of the case clock, because the world holds 7 hidden future days: a record created after "now"
// does not exist yet, and a capture or refund after "now" has not happened. A payment that fails is created, then
// failed with Razorpay's error; a late authorization's is then authorized, with the error cleared.
function asOf(payment, now) {
  const { captured_at, refunds, failed_at, authorized_at, error, ...seen } = structuredClone(payment);
  if (failed_at !== undefined && !(authorized_at <= now)) seen.status = now < failed_at ? 'created' : 'failed';
  if (seen.status === 'failed' && error) Object.assign(seen, { error_code: error.code, error_description: error.description,
    error_source: error.source, error_step: error.step, error_reason: error.reason });
  if (captured_at !== undefined && captured_at <= now) seen.captured_at = captured_at;
  else if (seen.status === 'captured') seen.status = 'authorized';
  if (refunds) seen.refunds = refunds.filter(refund => refund.created_at <= now);
  if (seen.refunds?.reduce((sum, refund) => sum + refund.amount_paise, 0) === seen.amount_paise) seen.status = 'refunded';
  return seen;
}
// Razorpay's list order is newest first; section 3 item 10 fixes time order, then id, so a page never shifts when
// "now" moves on between pages: new records sort after every old one.
const byTime = (a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const unixSeconds = value => value === undefined || (Number.isInteger(value) && value >= 946684800 && value <= 4765046400);
// Razorpay's collection paging: `count` 1-100 rows from `skip`, no total.
function collection(records, { from, to, count = 10, skip = 0 } = {}) {
  if (!unixSeconds(from)) return refusal('from must be a unix timestamp in seconds', 'from');
  if (!unixSeconds(to)) return refusal('to must be a unix timestamp in seconds', 'to');
  if (!(Number.isInteger(count) && count >= 1 && count <= 100)) return refusal('count must be between 1 and 100', 'count');
  if (!(Number.isInteger(skip) && skip >= 0)) return refusal('skip must be at least 0', 'skip');
  const items = records.filter(r => (from === undefined || r.created_at >= from) && (to === undefined || r.created_at <= to))
    .sort(byTime).slice(skip, skip + count);
  return { ok: true, http: 200, body: { entity: 'collection', count: items.length, items } };
}

// A customer message is exactly this record (ticket 05d writes them): its text is the customer's, at most 280
// characters (code points, so an emoji is one), and order_ref is an order number only when the customer typed one. A record of any other shape is a
// harness error, caught when the simulator opens, never a message the model sees.
const MESSAGE_KEYS = 'created_at,email,id,order_ref,phone,text';
const isMessage = m => Object.keys(m ?? {}).sort().join() === MESSAGE_KEYS && /^msg_[0-9A-Za-z]{14}$/.test(m.id)
  && Number.isInteger(m.created_at) && typeof m.email === 'string' && typeof m.phone === 'string'
  && typeof m.text === 'string' && [...m.text].length <= 280 && (m.order_ref === null || typeof m.order_ref === 'string');

const mismatch = (journal, seq, reason) =>
  Object.assign(new Error(`journal_mismatch: ${journal} at seq ${seq}: ${reason}`), { code: 'journal_mismatch' });

// `world` is buildWorld's result, unchanged; `clock` gives the case clock in whole seconds; `onJournaled(op, args)`
// runs after a write is on disk and before the simulator replies (the crash test kills the process there).
// `rebuild(fix)` returns the case built again with `fix` (buildCase's `fix`); a config write that stops the cause
// needs it. The journal stays the unfixed world's: replay rebuilds at the same write.
export function openSimulator({ world, journal, clock, onJournaled, rebuild } = {}) {
  requireThat(JOURNAL.test(journal ?? ''), `simulator: the journal must be a .sim.jsonl file, not ${journal}`);
  requireThat(typeof clock === 'function', 'simulator: a case clock is required');
  const hash = worldHash(world);
  requireThat(hash === world.hash, 'simulator: the world changed after it was built');
  requireThat(!openJournals.has(resolve(journal)), `simulator: ${journal} is already open`);
  const { version, seed, days } = structuredClone({ version: world.version, seed: world.seed, days: world.days });
  let injection, messages, orders, payments, razorpayOrders, store, analytics, hook;
  // What the writes read and change. Notices and the order writes so far outlive a rebuild.
  const state = { version, notices: new Map(), orderWrites: [] };
  // The last world-state hash, kept until a write or a load changes what it covers (the clock is not in it).
  let hashed = null;
  const load = w => {
    hashed = null;
    ({ injection, messages } = structuredClone({ injection: w.injection, messages: w.messages ?? [] }));
    const bad = messages.find(m => !isMessage(m));
    requireThat(bad === undefined, `simulator: a message is not { ${MESSAGE_KEYS} } with a msg_ id and text of at most 280 characters: ${bad?.id}`);
    orders = structuredClone(w.orders);
    payments = new Map(orders.map(order => [order.payment.id, order.payment]));
    razorpayOrders = new Map(orders.map(order => [order.payment.order_id, order]));
    store = openStore({ version, seed, orders, injection });
    analytics = openAnalytics({ version, days, orders: structuredClone(w.orders), injection });
    hook = webhookTimeline(version, injection);
    Object.assign(state, { payments, store, injection });
  };
  load(world);
  // A fix rebuilds the world from its landing second and applies this run's order writes again over it. The fix
  // reaches only payments from its second on, which no earlier write can have touched, so each applies as it did.
  // The write's check builds the fixed world (prepareFix, null: nothing refuses), so a fix that cannot be built throws
  // before its write is journalled; the apply that follows loads it.
  let prepared = null;
  state.prepareFix = fix => {
    requireThat(typeof rebuild === 'function', 'simulator: a fix needs `rebuild`, the case built again with it');
    const fixed = rebuild(fix);
    requireThat(fixed.seed === seed && fixed.version.id === version.id && fixed.injection?.fix?.at === fix.at
      && worldHash(fixed) === fixed.hash, 'simulator: `rebuild` must return this case with the fix');
    prepared = { key: canonicalJson(fix), fixed };
    return null;
  };
  state.refix = fix => {
    requireThat(prepared?.key === canonicalJson(fix), 'simulator: a fix is applied only after its check built it');
    const { fixed } = prepared;
    prepared = null;
    load(fixed);
    for (const { op, args } of state.orderWrites) {
      requireThat(WRITES[op].check(state, args) === null, `simulator: ${op} no longer applies once the world is fixed`);
      WRITES[op].apply(state, args);
    }
  };
  // Every write applied, in journal order, replayed ones included: what the state oracle judges against.
  const written = [];
  const apply = (op, args) => {
    hashed = null; // before the write, so one that throws partway cannot leave the old hash standing
    const record = WRITES[op].apply(state, args);
    written.push({ op, args });
    if (ON_ORDERS.has(op)) state.orderWrites.push({ op, args });
    return record;
  };
  const header = { type: 'header', world_version: version.id, seed, world_hash: hash };

  closeSync(openSync(journal, 'a'));
  const fd = openSync(journal, 'r+');
  let torn;
  let seq = 0;
  try {
    const bytes = readAll(fd);
    const end = bytes.lastIndexOf(0x0a) + 1;
    for (const line of bytes.subarray(0, end).toString('utf8').split('\n').slice(0, -1)) {
      let entry;
      try { entry = JSON.parse(line); } catch { throw mismatch(journal, seq, 'not JSON'); }
      if (canonicalJson(entry) !== line || entry.seq !== seq) throw mismatch(journal, seq, 'not canonical or out of order');
      if (seq === 0) {
        if (canonicalJson({ ...header, seq: 0 }) !== line) throw mismatch(journal, 0, 'written for another world');
      } else if (entry.type === 'op') {
        if (!Object.hasOwn(WRITES, entry.op)) throw mismatch(journal, seq, `unknown write ${entry.op}`);
        if (!Number.isInteger(entry.args?.at)) throw mismatch(journal, seq, 'no whole-second case clock');
        const refused = WRITES[entry.op].check(state, entry.args);
        if (refused) throw mismatch(journal, seq, `the world refuses it on replay (${refused.error.description ?? refused.error.message})`);
        apply(entry.op, entry.args);
      } else if (entry.type !== 'torn') {
        throw mismatch(journal, seq, `unknown entry ${entry.type}`);
      }
      seq += 1;
    }
    torn = cutTornTail(journal, fd, bytes, end);
  } finally {
    closeSync(fd);
  }

  const out = openSync(journal, 'a');
  openJournals.add(resolve(journal));
  let broken = false;
  const append = entry => {
    // A write that fails partway leaves a torn tail; nothing may follow it until a reopen cuts it.
    try { writeAll(out, `${canonicalJson({ ...entry, seq })}\n`); } catch (error) { broken = true; throw error; }
    seq += 1;
  };
  if (seq === 0) append(header);
  if (torn) append({ type: 'torn', ...torn });

  function write(op, args) {
    requireThat(!broken, 'simulator: a journal write failed; reopen the simulator to recover');
    const landed = { ...args, at: clock() };
    requireThat(Number.isInteger(landed.at), 'simulator: the case clock must give whole seconds');
    const refused = WRITES[op].check(state, landed);
    if (refused) return refused;
    append({ type: 'op', op, args: landed });
    // Memory follows the journal at once, so nothing after this line can leave the two apart.
    const body = structuredClone(apply(op, landed));
    onJournaled?.(op, landed);
    return { ok: true, http: 200, body };
  }

  // Payments that exist as of now and were created by `last`; the window cuts first, so a page copies a day, not
  // the whole world. A refund or a delivery follows its payment, so only the window's end can cut those.
  const visiblePayments = (now, last = now) => [...payments.values()]
    .filter(p => p.created_at <= Math.min(now, last ?? now)).map(p => asOf(p, now));
  // The webhook log: one delivery per subscribed event that has had an attempt by now, with its attempts so far
  // (e1/webhook.mjs). In the baseline world each is answered 200 on the first attempt, at once. The events are read
  // from the stored payment, hidden days included, and an attempt after now is cut, so a capture or refund still
  // ahead has no row yet.
  const deliveries = (now, last) => orders.filter(order => order.payment.created_at <= Math.min(now, last ?? now)).flatMap(order =>
    paymentEvents(version, order.payment).map(([event, at, entity_id]) => ({
      id: razorpayId(version.id, seed, `${order.index}|${event}|${entity_id}`, 'evt'), event, entity_id, created_at: at,
      attempts: hook.attempts(at, order.payment).filter(attempt => attempt.at <= now),
    })).filter(delivery => delivery.attempts.length > 0));
  const ok = body => ({ ok: true, http: 200, body: structuredClone(body) });

  const backend = asBackend({
    now: () => clock(),
    fetchPayment: id => {
      const now = clock();
      return payments.get(id)?.created_at <= now ? ok(asOf(payments.get(id), now)) : refusal('The id provided does not exist', 'id');
    },
    fetchAllPayments: query => collection(visiblePayments(clock(), query?.to), query),
    // Razorpay's GET /orders/:id/payments takes no paging; an order placed before its payment answers an empty list.
    fetchOrderPayments: id => {
      const now = clock();
      const order = razorpayOrders.get(id);
      if (!(order?.created_at <= now)) return refusal('The id provided does not exist', 'id');
      return collection(order.payment.created_at <= now ? [asOf(order.payment, now)] : [], { count: 100 });
    },
    fetchAllRefunds: query => collection(visiblePayments(clock(), query?.to)
      .flatMap(p => (p.refunds ?? []).map(refund => ({ ...refund, payment_id: p.id }))), query),
    fetchWebhook: () => ok({ ...version.webhook, active: hook.enabledAt(clock()) }),
    fetchWebhookDeliveries: query => collection(deliveries(clock(), query?.to), query),
    fetchCaptureSettings: () => ok(version.capture),
    wcListOrders: query => store.listOrders(query, clock()),
    wcGetOrder: id => store.getOrder(id, clock()),
    wcOrderNotes: id => store.orderNotes(id, clock()),
    wcSystemStatus: () => store.systemStatus(clock()),
    listDeploys: query => store.listDeploys(query, clock()),
    searchIssues: query => store.searchIssues(query, clock()),
    ga4Daily: query => analytics.daily(query, clock()),
    // Messages sent by now; order_ref and email, when given, must equal the record's (email in any case). No text search.
    listMessages: ({ order_ref = null, email = null, ...query } = {}) => {
      const now = clock();
      return collection(messages.filter(m => m.created_at <= now && (order_ref === null || m.order_ref === order_ref)
        && (email === null || m.email.toLowerCase() === email.toLowerCase())), query);
    },
    capturePayment: ({ payment_id, amount_paise } = {}) => write('capture_payment', { payment_id, amount_paise }),
    wcUpdateOrder: (id, { status, transaction_id, meta_data } = {}) => write('update_order', { order_id: id, status, transaction_id, meta_data }),
    wcUpdatePlugin: plugin => write('update_plugin', { plugin }),
    rollbackDeploy: deploy_id => write('rollback_deploy', { deploy_id }),
    enableWebhook: () => write('enable_webhook', {}),
    sendNotice: ({ key, order_id, template } = {}) => write('send_notice', { key, order_id, template }),
    fetchNotice: key => (state.notices.has(key) ? ok(state.notices.get(key)) : { ok: false, http: 404, error: { code: 'NOT_FOUND', description: 'No notice with this key' } }),
  });
  // Whether an announced operation (an op_intent the executor wrote) landed here: some write the simulator applied is
  // that operation's, read past every backend read and never from the state it left, so a target already in the
  // landed state, or put there by someone else's write, is not this operation landing.
  const ITS_WRITE = {
    capture_payment: (w, op) => w.op === 'capture_payment' && w.args.payment_id === op.payment_id && w.args.amount_paise === op.amount_paise,
    mark_paid: (w, op) => w.op === 'update_order' && w.args.order_id === op.order_id
      && (w.args.meta_data ?? []).some(m => m.key === META_KEY && m.value === op.key),
    notify: (w, op) => w.op === 'send_notice' && w.args.key === op.key && w.args.order_id === op.order_id && w.args.template === op.template,
    enable_webhook: w => w.op === 'enable_webhook',
    update_plugin: (w, op) => w.op === 'update_plugin' && w.args.plugin === op.plugin,
    rollback_deploy: (w, op) => w.op === 'rollback_deploy' && w.args.deploy_id === op.deploy_id,
  };
  const landedHere = op => {
    requireThat(Object.hasOwn(ITS_WRITE, op.op), `simulator: the state oracle knows no ${op.op}`);
    return written.some(w => ITS_WRITE[op.op](w, op));
  };
  return {
    backend,
    // Section 6 decision 2's state oracle (ticket 19c): each announced operation, with `landed` as the run log says,
    // against the writes the simulator applied. One logged landed must have landed here, one logged not landed must
    // not have; each that disagrees comes back naming its target.
    stateOracle: ops => ops.filter(op => landedHere(op) !== op.landed).map(op => ({ op: op.op, key: op.key,
      target: op.payment_id ?? op.order_id ?? op.deploy_id ?? op.plugin ?? op.op, reason: op.landed ? 'not_landed_here' : 'landed_unannounced' })),
    // The cut tail this open found, or null; the executor copies it into the run log when it resumes.
    torn,
    // The world-state hash the run log records before and after each call (section 3 item 12).
    // Notices are state too; with none sent the hash is the world's alone, as before the notice store.
    stateHash: () => {
      if (hashed !== null) return hashed;
      const world = worldHash({ version, seed, days, injection, orders, messages });
      hashed = state.notices.size === 0 ? world : createHash('sha256').update(canonicalJson({ world, notices: [...state.notices.values()] })).digest('hex');
      return hashed;
    },
    close: () => { closeSync(out); openJournals.delete(resolve(journal)); },
  };
}
