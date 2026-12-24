// Server only. Prepares the records behind a proposal for someone outside the review: which record each citation
// names, what was observed and when. Each record type lists the only fields that leave this module, so a field a tool
// adds later stays hidden. Reasoning, delivery, run identity, decisions and outcomes are never read into the result.
import { orderAssociations, orderLinks } from './discovery-associations.mjs';
import { maskedFields } from './discovery-card.mjs';
import { read, toolCall } from './discovery-history.mjs';
import { proposalClaims } from './merchant-claims.mjs';
import { ist } from './tools/core.mjs';

// A field reader answers the value to show, null when the source recorded none, or undefined when it cannot read it.
const match = (re, make = v => v) => v => typeof v === 'string' && re.test(v) ? make(v) : undefined;
const count = v => Number.isSafeInteger(v) && v >= 0 ? v : undefined;
const flag = v => typeof v === 'boolean' ? v : undefined;
const word = match(/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/);
// Seconds up to the year 2100, so a time in milliseconds reads as unreadable rather than as a far-off year.
const clock = seconds => Number.isSafeInteger(seconds) && seconds >= 0 && seconds < 4102444800 ? ist(seconds) : undefined;
const local = match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/, v => v.replace('T', ' '));
const utc = match(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, v => clock(Date.parse(v) / 1000));
const rupees = match(/^\d{1,12}(\.\d{1,2})?$/, v => Math.round(Number(v) * 100));
const digits = match(/^\d{1,12}$/, Number);
const id = match(/^(pay|order|rfnd)_[0-9A-Za-z]{14}$/);
const issuePage = match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d{1,9}$/);

// Prose can name a person, and no mask can tell a name from a word. Only a plugin update in its fixed form is shown.
const PLUGIN_UPDATE = /^(Roll back: )?Update [a-z0-9-]{1,60} from \d+(\.\d+){1,3} to \d+(\.\d+){1,3}$/;

// Shown name: [the source's field, its reader]. `hidden` names what the source returned and this view leaves out.
const KINDS = {
  payment: { source: 'Razorpay', fields: { status: ['status', word], amount_paise: ['amount', count], currency: ['currency', word],
    captured: ['captured', flag], refunded_paise: ['amount_refunded', count], method: ['method', word],
    razorpay_order: ['order_id', id], created_at: ['created_at', clock] }, hidden: [] },
  refund: { source: 'Razorpay', fields: { status: ['status', word], amount_paise: ['amount', count], currency: ['currency', word],
    payment: ['payment_id', id], created_at: ['created_at', clock] }, hidden: [] },
  webhook: { source: 'Razorpay', fields: { event: ['event', word], about: ['entity_id', id], status: ['status', word],
    response_code: ['response_code', count], attempts: ['attempts', count], created_at: ['created_at', clock],
    last_attempt_at: ['last_attempt_at', clock] }, hidden: [] },
  order: { source: 'WooCommerce', fields: { status: ['status', word], amount_paise: ['total', rupees], currency: ['currency', word],
    payment_method: ['payment_method', word], payment: ['transaction_id', id], created_at: ['date_created', local],
    paid_at: ['date_paid', local], changed_at: ['date_modified', local] }, hidden: ['billing', 'notes'] },
  message: { source: 'Customer message', fields: { created_at: ['created_at', clock] }, hidden: ['email', 'phone', 'text'] },
  deploy: { source: 'GitHub', fields: { change: ['change', match(PLUGIN_UPDATE)], created_at: ['created_at', utc] }, hidden: ['creator', 'description'] },
  issue: { source: 'GitHub', fields: { status: ['state', word], page: ['html_url', issuePage], created_at: ['created_at', utc],
    changed_at: ['updated_at', utc], closed_at: ['closed_at', utc] }, hidden: ['title', 'body'] },
  traffic_day: { source: 'Google Analytics', fields: { sessions: ['sessions', digits], checkouts: ['checkouts', digits],
    purchases: ['ecommercePurchases', digits], purchase_paise: ['purchaseRevenue', rupees],
    currency: ['currency', word] }, hidden: [] },
};

// What each tool returns, where its rows are, and which cited IDs it could have returned.
const deployRow = d => ({ ...d, ...(PLUGIN_UPDATE.test(d.description) ? { change: d.description, description: null } : { change: undefined }) });
const items = r => r.items, whole = r => r, one = r => [r];
const PAYMENT = /^(pay|order)_/, ORDER = /^order:/;
const TOOLS = {
  fetch_payment: ['payment', one, PAYMENT], fetch_all_payments: ['payment', items, PAYMENT], fetch_order_payments: ['payment', items, PAYMENT],
  fetch_all_refunds: ['refund', items, /^rfnd_/], webhook_deliveries: ['webhook', items, /^evt_/],
  wc_list_orders: ['order', whole, ORDER], wc_get_order: ['order', r => [{ ...r.order, notes: r.notes }], ORDER],
  list_messages: ['message', items, /^msg_/], list_deploys: ['deploy', r => r.map(deployRow), /^deploy:/],
  search_plugin_issues: ['issue', items, /^issue:/],
  ga4_run_report: ['traffic_day', r => (r.rows ?? []).map(row => ({ currency: r.metadata?.currencyCode, ...Object.fromEntries(
    (r.metricHeaders ?? []).map((h, i) => [h?.name, row.metricValues?.[i]?.value])) })), /^ga4:/],
};
const BY_ID = { fetch_payment: true, wc_get_order: true };
const NOT_FOUND = /^No (payment|order) \S+ exists as of now/;

function observe(kind, row, envelope) {
  const fields = {}, unreadable = [];
  const withheld = KINDS[kind].hidden.filter(field => row[field] != null && row[field] !== '' && row[field].length !== 0);
  for (const [name, [field, readField]] of Object.entries(KINDS[kind].fields)) {
    if (row[field] === undefined) continue;
    // WooCommerce writes '' for an order with no transaction.
    const value = row[field] === null || row[field] === '' ? null : readField(row[field]);
    if (value === undefined) unreadable.push(name);
    else fields[name] = value;
  }
  const at = typeof envelope.as_of === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(envelope.as_of) ? envelope.as_of : null;
  return { at, fields, unreadable, withheld };
}

// Whether two records belong together: yes, not at all, or only by an identifier that conflicts.
function relation(a, b, link) {
  const x = link(a.id), y = link(b.id), touches = [...a.links].some(l => b.refs.has(l)) || [...b.links].some(l => a.refs.has(l));
  if (x.order && x.order === y.order) return 'linked';
  if (!touches && ![...a.refs].some(r => b.refs.has(r))) return null;
  if (a.kind === 'order' || b.kind === 'order') return 'uncertain';
  // A refund, event or message that names two records belongs to neither.
  return [[a, b], [b, a]].some(([from, to]) => from.links.size > 1 && [...from.links].some(l => to.refs.has(l))) ? 'uncertain' : 'linked';
}

function prepare(proposal, calls, prefix) {
  const final = proposal.arguments;
  const found = orderAssociations(null, [], [{ seq: 0, calls, notes: [{ type: 'proposal', seq: 0, call: 0 }], proposal: { final } }]);
  const link = orderLinks(found.calls.flatMap(c => c.records));
  const envelopes = calls.map(c => { try { return JSON.parse(c.result); } catch { return null; } });

  const records = new Map();
  for (const [i, call] of found.calls.entries()) {
    if (!call.records.length) continue;
    const [kind, rowsOf] = TOOLS[call.tool], rows = rowsOf(envelopes[i].result);
    for (const { refs, links, index } of call.records) {
      if (!refs.length) continue;
      const [ref] = refs;
      if (!records.has(ref)) records.set(ref, { id: ref, kind, refs: new Set(), links: new Set(), observations: [] });
      const record = records.get(ref);
      refs.forEach(r => record.refs.add(r));
      links.forEach(l => record.links.add(l));
      record.observations.push(observe(kind, rows[index], envelopes[i]));
    }
  }

  // A lookup by ID speaks for that ID alone. A list speaks for its whole kind only when it broke, since a refused or
  // rejected list never looked. A reply that says the record does not exist is an answer.
  const unanswered = ref => found.calls.some((call, i) => {
    if (call.status === 'ran' || !TOOLS[call.tool]?.[2].test(ref) || NOT_FOUND.test(envelopes[i]?.note)) return false;
    return call.requested.some(r => r.ref === ref)
      || (!BY_ID[call.tool] && ['missing_outcome', 'harness_error', 'unknown_result'].includes(call.status));
  });
  // "This order has no payments" is evidence, not a lost record.
  const noPayments = ref => found.calls.some(call => call.tool === 'fetch_order_payments' && call.status === 'ran'
    && !call.records.length && call.requested.some(r => r.ref === ref));
  const locate = ref => {
    const which = has => [...records.values()].filter(has).map(r => r.id);
    const returned = which(r => r.refs.has(ref)), named_by = returned.length ? [] : which(r => r.links.has(ref));
    const state = returned.length ? 'found' : noPayments(ref) ? 'no_payments' : unanswered(ref) ? 'unavailable' : 'missing';
    return { state, records: returned, named_by };
  };
  const sources = [final, ...final.side_findings];
  const citations = sources.flatMap((source, i) => source.evidence_ids.map((ref, index) => {
    // The associations drop an ID in no known form. Refuse it rather than show one citation fewer.
    if (!found.citations.some(c => c.side === (i ? i - 1 : null) && c.index === index && c.ref === ref)) throw Error('Unknown citation');
    return { ref, side_finding: i ? i - 1 : null, ...locate(ref) };
  }));
  const shown = calls.filter(c => c.added_to_history).map(c => ({ tool: c.tool, arguments: c.arguments, text: c.result }));
  const claims = proposalClaims(proposal, shown, prefix, { citations, locate });

  const named = new Set(claims.filter(c => c.kind === 'record').flatMap(c => [...c.records, ...c.named_by])), kept = new Set(named);
  for (const ref of named) for (const other of records.values()) if (relation(records.get(ref), other, link)) kept.add(other.id);
  return { citations, claims, records: [...kept].map(ref => {
    const record = records.get(ref), { order, uncertain } = link(ref);
    return { id: ref, kind: record.kind, source: KINDS[record.kind].source, order, uncertain, observations: record.observations,
      related: [...kept].flatMap(other => {
        const how = other === ref ? null : relation(record, records.get(other), link);
        return how ? [{ id: other, uncertain: how === 'uncertain' }] : [];
      }) };
  }) };
}

// { status: 'ready', citations, claims, records }, 'no_proposal' for a run that ended without one, or 'withheld'. A failure
// never says why, since the reason could quote what it is hiding.
export function merchantEvidence(source) {
  try {
    const events = read(source), proposal = events.find(e => e.type === 'proposal');
    if (!proposal) return { status: 'no_proposal' };
    const prefix = events.slice(0, proposal.seq);
    const outcomes = new Map(prefix.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
    const calls = prefix.filter(e => e.type === 'call_intent' && e.seq !== proposal.intent).map(e => toolCall(e, outcomes.get(e.seq)));
    const evidence = maskedFields(prepare(proposal, calls, prefix), prefix);
    return evidence ? { status: 'ready', ...evidence } : { status: 'withheld' };
  } catch {
    return { status: 'withheld' };
  }
}
