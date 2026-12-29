// The WooCommerce side of the simulator (ticket 09): orders as the store sees them as of the case clock, the notes
// WooCommerce and Razorpay's plugin write on them, the system status, the store's deploys and the plugin's issues. Answers have the backend interface's form,
// { ok, http, headers?, body } or { ok: false, http, error }, with WooCommerce's own error shape; bodies are raw
// records, which e1/tools/woocommerce.mjs gives WooCommerce's REST shapes.
import { createHash } from 'node:crypto';
import { customerFor, fromStoreTime } from './world.mjs';

const invalid = param => ({ ok: false, http: 400,
  error: { code: 'rest_invalid_param', message: `Invalid parameter(s): ${param}`, data: { status: 400 } } });
const noOrder = { ok: false, http: 404, error: { code: 'woocommerce_rest_shop_order_invalid_id', message: 'Invalid ID.', data: { status: 404 } } };
const byTime = (a, b) => a.at - b.at || a.woo_id - b.woo_id || a.k - b.k;

// An order's notes: the plugin's Razorpay order note at checkout (woo-razorpay.php createRazorpayOrderId), then
// the notes the world or a case's cause wrote on it (world.mjs order_notes), each at its own time.
const notesOf = order => [{ at: order.created_at, note: `Razorpay OrderId: ${order.payment.order_id}` },
  ...(order.notes ?? []).map(n => ({ at: n.created_at, note: n.note }))].map((n, k) => ({ woo_id: order.woo_id, k, ...n }));

// The order's status as of now: the latest of its changes so far (placed: pending; paid: processing; a cause's
// failed_at, as #670's cron job writes it: failed). An order the webhook never reaches keeps status pending. A
// status the store cannot place in time is refused, so a new cause that sets one must add its time here first.
const TIMED = { pending: 'created_at', processing: 'paid_at', failed: 'failed_at' };
// The status names WooCommerce writes in its own "Order status changed" note.
const LABEL = { pending: 'Pending payment', processing: 'Processing', failed: 'Failed' };
function stateAt(order, now) {
  if (!Object.hasOwn(TIMED, order.status)) throw new Error(`store: order ${order.woo_id} has status ${order.status}, which has no time`);
  const changes = Object.entries(TIMED).filter(([, field]) => order[field] !== undefined && order[field] <= now)
    .map(([status, field]) => ({ status, modified_at: order[field] })).sort((a, b) => a.modified_at - b.modified_at);
  return changes.at(-1);
}

// The plugin a cause or decoy installs a version of, by its kind; #670's installs Razorpay 4.8.8 when it starts.
const RAZORPAY = 'woo-razorpay/woo-razorpay.php';
const INSTALLS = { plugin_670: RAZORPAY, new_plugin_release: RAZORPAY, safe_plugin_update: RAZORPAY };
function injectedUpdates(injection, plugin) {
  return [injection?.cause, injection?.decoy].filter(i => i?.plugin_version !== undefined).filter(i => {
    if (!Object.hasOwn(INSTALLS, i.kind)) throw new Error(`store: ${i.kind} installs a plugin version but names no plugin`);
    return INSTALLS[i.kind] === plugin;
  }).map(i => ({ at: i.starts_at, version: i.plugin_version }))
    // A fix that updates the plugin installs the version it names, over the cause's.
    .concat(injection?.fix?.effect === 'update_plugin' && INSTALLS[injection.cause.kind] === plugin
      ? [{ at: injection.fix.at, version: injection.fix.version }] : []);
}

// GitHub's lexical issue search, cut to what search_plugin_issues takes: words, which must each begin a word of the
// issue's title or body (GitHub also stems), and four qualifiers. A token is a qualifier when letters come before its
// colon and something after ("is:open"; not "8.3:" or "10:30"). Another qualifier, GitHub's AND, OR and NOT (which
// this search does not run), a query with no words or qualifiers, or words over 256 characters is GitHub's 422.
// Returns { words, state } or null.
const WORD = /[\p{L}\p{N}]+(?:\.[\p{L}\p{N}]+)*/gu;
const QUALIFIER = /^[a-z_]+:\S+$/;
export const ISSUE_QUALIFIERS = Object.freeze(['is:open', 'is:closed', 'is:issue']);
export function parseIssueQuery(q, repo) {
  const raw = q.split(/\s+/).filter(Boolean);
  if (raw.some(t => ['AND', 'OR', 'NOT'].includes(t))) return null;
  const tokens = raw.map(t => t.toLowerCase());
  const qualifiers = tokens.filter(t => QUALIFIER.test(t)), text = tokens.filter(t => !QUALIFIER.test(t));
  if (qualifiers.some(t => !ISSUE_QUALIFIERS.includes(t) && t !== `repo:${repo}`)) return null;
  const words = text.flatMap(t => t.match(WORD) ?? []);
  if (text.join(' ').length > 256 || (words.length === 0 && qualifiers.length === 0)) return null;
  const state = ['open', 'closed'].filter(s => qualifiers.includes(`is:${s}`));
  return { words, state };
}
const searchInvalid = { ok: false, http: 422, error: { message: 'Validation Failed', errors: [{ resource: 'Search', field: 'q', code: 'invalid' }] } };

const isRollback = d => Number(d.description.startsWith('Roll back: '));

// `orders` are the simulator's own; `version`, `seed` and `injection` the world's.
export function openStore({ version, seed, orders, injection = null }) {
  const { store, catalog } = version;
  // An injected update is placed after a version's own update at the same second, so it wins the tie.
  const plugins = store.plugins.map(p => ({ ...p, updates: [...p.updates, ...injectedUpdates(injection, p.plugin)].sort((a, b) => a.at - b.at) }));
  const updateText = (p, i) => `Update ${p.plugin.split('/')[0]} from ${i === 0 ? p.version : p.updates[i - 1].version} to ${p.updates[i].version}`;
  // The deploy the case's cause made at its start: a bad deploy's own, or the plugin update #670's installs. A fix
  // that rolls it back is a deploy of its own, "Roll back: " and its text, when it lands; rolling back a plugin
  // update installs the version before it again, logged only as that rollback (ticket 37).
  const cause = injection?.cause, fix = injection?.fix;
  let causeText = cause?.deploy ?? null;
  for (const p of plugins.filter(p => cause && INSTALLS[cause.kind] === p.plugin)) {
    const i = p.updates.findLastIndex(u => u.at === cause.starts_at && u.version === cause.plugin_version);
    if (i < 0) throw new Error(`store: ${cause.kind}'s update of ${p.plugin} is not in its timeline`);
    causeText = updateText(p, i);
    if (fix?.effect !== 'rollback_deploy') continue;
    // Rolling back one update must not undo a later one unlogged, so none may land between the two.
    if (p.updates.some(u => u.at > cause.starts_at && u.at <= fix.at)) throw new Error(`store: ${p.plugin} updated again before the rollback`);
    p.updates.push({ at: fix.at, version: i === 0 ? p.version : p.updates[i - 1].version, rollback: `Roll back: ${causeText}` });
    p.updates.sort((a, b) => a.at - b.at);
  }
  // The deploy log: the baseline's code deploys, and one deploy per plugin update from the same `plugins` that
  // system status reads, so the two cannot disagree. Ids are given in time order after the merge, so an injected
  // deploy takes its place in the sequence instead of standing out at the end (section 3 item 10).
  const pluginDeploys = plugins.flatMap(p => p.updates.map((u, i) => ({ at: u.at, description: u.rollback ?? updateText(p, i) })));
  // A cause that is a code deploy (a bad deploy's) adds its own, at its start, and its rollback when that lands.
  const causeDeploys = [cause, injection?.decoy].filter(i => i?.deploy !== undefined).map(i => ({ at: i.starts_at, description: i.deploy }));
  if (fix?.effect === 'rollback_deploy' && cause.deploy !== undefined) causeDeploys.push({ at: fix.at, description: `Roll back: ${cause.deploy}` });
  const deploys = [...store.deploys.map(d => ({ at: fromStoreTime(d.at, version.utc_offset_s), description: d.description })), ...pluginDeploys, ...causeDeploys]
    // A rollback in the same second as the deploy it undoes still comes after it.
    .sort((a, b) => a.at - b.at || isRollback(a) - isRollback(b) || (a.description < b.description ? -1 : a.description > b.description ? 1 : 0))
    .map((d, i) => ({ id: store.first_deploy_id + i, ...d,
      sha: createHash('sha256').update(`${version.id}|${seed}|deploy|${d.at}|${d.description}`).digest('hex').slice(0, 40) }));
  // WooCommerce numbers line items and notes as they are written, so both follow time order across the store.
  let nextItem = store.first_item_id;
  const items = new Map(orders.map(order => [order.woo_id,
    order.items.map(item => ({ ...item, item_id: nextItem++, name: catalog.find(c => c.sku === item.sku).name }))]));
  const notes = new Map(orders.map(order => [order.woo_id, []]));
  orders.flatMap(notesOf).sort(byTime).forEach((n, i) => notes.get(n.woo_id).push({ ...n, id: store.first_note_id + i }));
  const byId = new Map(orders.map(order => [order.woo_id, order]));
  const inOrder = [...orders].sort((a, b) => a.created_at - b.created_at || a.woo_id - b.woo_id);
  const offset = version.utc_offset_s;
  const { repo } = version.plugin_issues;
  const issues = version.plugin_issues.issues.map(i => ({ ...i, opened: fromStoreTime(i.opened, offset),
    closed: i.closed === null ? null : fromStoreTime(i.closed, offset), comments: i.comments.map(c => fromStoreTime(c, offset)),
    words: `${i.title} ${i.body}`.toLowerCase().match(WORD) }));

  const asOf = (order, now) => {
    const { status, modified_at } = stateAt(order, now), paid = status === 'processing';
    return {
      woo_id: order.woo_id, status, created_at: order.created_at,
      modified_at, ...(paid && { paid_at: order.paid_at, payment_id: order.transaction_id ?? order.payment.id }),
      ...(order.meta_data && { meta_data: structuredClone(order.meta_data) }),
      total_paise: order.total_paise, subtotal_paise: order.subtotal_paise, discount_paise: order.discount_paise,
      items: structuredClone(items.get(order.woo_id)), customer: customerFor(version, seed, order.index),
      payment_method: store.payment_method, payment_method_title: store.payment_method_title,
    };
  };
  const visible = (id, now) => (byId.get(id)?.created_at <= now ? byId.get(id) : null);
  // Ids were given in time order from first_note_id, so the next is one past the last.
  let nextNote = store.first_note_id + [...notes.values()].reduce((sum, list) => sum + list.length, 0);

  return {
    // GET /wc/v3/orders with after/before in site time, per_page and offset. WooCommerce sorts by date; section 3
    // item 10 fixes time order, then id. X-WP-Total counts only what exists as of now. No status filter: a status
    // changes as the clock moves, which would shift an offset cursor past rows (rows carry their status instead).
    // A refund made in Razorpay's dashboard reaches the store as refund.created, which the plugin ignores while the
    // order still needs payment (Pending or Failed); every refund this world makes meets that, so no order turns
    // Refunded, and #664's arrive before the order is paid.
    listOrders({ after, before, per_page = 10, offset: skip = 0 } = {}, now) {
      const from = fromStoreTime(after, offset), to = fromStoreTime(before, offset);
      if (Number.isNaN(from)) return invalid('after');
      if (Number.isNaN(to)) return invalid('before');
      if (!(Number.isInteger(per_page) && per_page >= 1 && per_page <= 100)) return invalid('per_page');
      if (!(Number.isInteger(skip) && skip >= 0)) return invalid('offset');
      // The page is cut before each order is read as of now, so a whole-store read costs one pass, not one per page.
      const matching = inOrder.filter(o => o.created_at >= from && o.created_at <= Math.min(to, now));
      return { ok: true, http: 200, headers: { 'X-WP-Total': matching.length, 'X-WP-TotalPages': Math.ceil(matching.length / per_page) },
        body: matching.slice(skip, skip + per_page).map(o => asOf(o, now)) };
    },
    getOrder(id, now) {
      const order = visible(id, now);
      return order ? { ok: true, http: 200, body: asOf(order, now) } : noOrder;
    },
    // GET /wc/v3/orders/<id>/notes; WooCommerce lists newest first, section 3 item 10 oldest first.
    orderNotes(id, now) {
      if (!visible(id, now)) return noOrder;
      return { ok: true, http: 200, body: notes.get(id).filter(n => n.at <= now).map(({ id: noteId, at, note }) => ({ id: noteId, at, note })) };
    },
    // GET /repos/{owner}/{repo}/deployments with per_page and an offset in place of page: what has deployed by now,
    // oldest first (section 3 item 10; GitHub lists newest first).
    listDeploys({ per_page = 30, offset: skip = 0 } = {}, now) {
      if (!(Number.isInteger(per_page) && per_page >= 1 && per_page <= 100)) return invalid('per_page');
      const done = deploys.filter(d => d.at <= now);
      return { ok: true, http: 200, body: done.slice(skip, skip + per_page).map(d => ({ ...d, creator: store.deployer })) };
    },
    // One deploy by id as of now, or null: what a rollback names.
    deploy: (id, now) => deploys.find(d => d.id === id && d.at <= now) ?? null,
    // The deploy the case's cause made, whose rollback is a fix (case.mjs FIXES), or null.
    causeDeploy: () => deploys.find(d => causeText !== null && d.at === cause.starts_at && d.description === causeText) ?? null,
    // GET /search/issues for the plugin's repository with per_page and an offset in place of page: issues opened by
    // now, each as of now (its state, comment count and last change), oldest first in place of best match (section 3
    // item 10). total_count counts only what exists as of now.
    searchIssues({ q, per_page = 30, offset: skip = 0 } = {}, now) {
      const query = typeof q === 'string' ? parseIssueQuery(q, repo) : null;
      if (!query) return searchInvalid;
      if (!(Number.isInteger(per_page) && per_page >= 1 && per_page <= 100)) return invalid('per_page');
      const matching = issues.filter(i => i.opened <= now).map(i => {
        const closed = i.closed !== null && i.closed <= now, comments = i.comments.filter(c => c <= now);
        return { ...i, state: closed ? 'closed' : 'open', closed_at: closed ? i.closed : null, comments: comments.length,
          updated_at: Math.max(i.opened, ...comments, closed ? i.closed : i.opened) };
      }).filter(i => (query.state.length === 0 || query.state.every(s => s === i.state))
        && query.words.every(w => i.words.some(word => word.startsWith(w))))
        .sort((a, b) => a.opened - b.opened || a.number - b.number)
        .map(({ number, title, labels, state, comments, opened, updated_at, closed_at, body }) => ({
          html_url: `https://github.com/${repo}/issues/${number}`, number, title, labels: [...labels], state, comments,
          created_at: opened, updated_at, closed_at, body }));
      return { ok: true, http: 200, body: { total_count: matching.length, incomplete_results: false, items: matching.slice(skip, skip + per_page) } };
    },
    // PUT /wc/v3/orders/<id>, cut to the one update the executor makes (section 6 item 6): status `processing`, a
    // `transaction_id` and `meta_data` entries. As WooCommerce does, a move to processing sets date_paid and writes
    // its own status-change note (the echo); a meta entry replaces the order's entry with the same key, the last of a
    // request's entries winning, so a repeat never adds a second. `check` changes nothing; `apply` is what the
    // simulator journals and replays.
    checkUpdate(id, { status, transaction_id, meta_data } = {}, at) {
      if (!visible(id, at)) return noOrder;
      if (status !== 'processing') return invalid('status');
      if (typeof transaction_id !== 'string' || transaction_id === '') return invalid('transaction_id');
      if (!Array.isArray(meta_data) || !meta_data.every(m => typeof m?.key === 'string' && typeof m.value === 'string')) return invalid('meta_data');
      return null;
    },
    applyUpdate(id, { transaction_id, meta_data }, at) {
      const order = byId.get(id), was = stateAt(order, at).status;
      if (was !== 'processing') {
        order.paid_at = at;
        // Paid now, the order leaves the future the world held for it: a failure in this second or later (#670's
        // cron) never comes, and the notes the world wrote for its later changes, which every note after `at` is
        // (world.mjs orderNotes), are never written.
        if (order.failed_at >= at) delete order.failed_at;
        notes.set(id, notes.get(id).filter(n => n.at <= at));
        notes.get(id).push({ id: nextNote++, woo_id: id, at, note: `Order status changed from ${LABEL[was]} to Processing.` });
      }
      order.transaction_id = transaction_id;
      const incoming = [...new Map(meta_data.map(m => [m.key, m])).values()];
      order.meta_data = [...(order.meta_data ?? []).filter(m => !incoming.some(n => n.key === m.key)), ...structuredClone(incoming)];
      return asOf(order, at);
    },
    // GET /wc/v3/system_status: each plugin at its last update by now.
    systemStatus(now) {
      const asOfNow = plugins.map(({ updates, ...plugin }) =>
        ({ ...plugin, version: updates.filter(u => u.at <= now).at(-1)?.version ?? plugin.version }));
      return { ok: true, http: 200, body: { home_url: store.home_url, wp_version: store.wp_version, currency: store.currency, plugins: asOfNow } };
    },
  };
}
