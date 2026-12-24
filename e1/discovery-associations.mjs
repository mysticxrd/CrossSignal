// Server only. Resolve identifiers inside one attempt, before masking. Neither
// proposal prose nor argument pairs establish relationships between records.
import { REF } from './tools/propose.mjs';

const valid = new RegExp(REF);
const typed = (id, prefix) => typeof id === 'string' && id.startsWith(prefix + '_') && valid.test(id) ? id : null;
const woo = id => Number.isSafeInteger(id) && id > 0 && id <= 999999999 ? 'order:' + id : null;
const orderText = s => typeof s === 'string' && /^[1-9]\d{0,8}$/.test(s) ? woo(Number(s)) : null;
const unique = values => [...new Set(values.filter(Boolean))];
const effects = args => Array.isArray(args?.effects) ? args.effects.flatMap(e =>
  Array.isArray(e?.order_ids) ? e.order_ids.map(woo) : []) : [];

export function proposalTargets(proposal) {
  const asks = Array.isArray(proposal?.asks) ? proposal.asks.map(a => woo(a?.order_id)) : [];
  return unique([...effects(proposal), ...asks]);
}

function requested(call) {
  let args;
  try { args = JSON.parse(call.arguments); } catch { return []; }
  switch (call.tool) {
    case 'wc_get_order': return [woo(args?.order_id)];
    case 'list_messages': return [orderText(args?.order_id)];
    case 'fetch_payment': return [typed(args?.payment_id, 'pay')];
    case 'fetch_order_payments': return [typed(args?.order_id, 'order')];
    case 'price_orders': return effects(args);
    case 'propose': return proposalTargets(args);
    default: return [];
  }
}

// refs are records this row supplies. links only identify related entities:
// a refund mentioning a payment does not return the payment.
function row(refs, links = []) {
  return { refs: unique(refs), links: unique(links) };
}

const payment = p => row([typed(p.id, 'pay'), typed(p.order_id, 'order')]);
const eventEntity = new Map([['payment.authorized', 'pay'], ['order.paid', 'order'], ['refund.created', 'rfnd']]);
const aggregate = new Set(['price_orders', 'propose', 'store_revenue', 'payment_outcomes', 'compare_records',
  'late_authorizations', 'webhook_delivery_stats', 'ga4_run_report']);

function records(call) {
  // resultStatus has checked the exact envelope, tool and returned page shape.
  if (call.status !== 'ran') return [];
  const { result: r } = JSON.parse(call.result);
  switch (call.tool) {
    case 'wc_list_orders': return r.map(o => row([woo(o.id)], [typed(o.transaction_id, 'pay')]));
    case 'wc_get_order': {
      const notes = Array.isArray(r.notes) ? r.notes : [];
      const ids = notes.flatMap(n => n?.author === 'system' && n.customer_note === false && typeof n.note === 'string'
        ? [/^Razorpay OrderId: (order_[0-9A-Za-z]{14})$/.exec(n.note)?.[1]] : []);
      return [row([woo(r.order.id)], [typed(r.order.transaction_id, 'pay'), ...ids])];
    }
    case 'fetch_payment': return [payment(r)];
    case 'fetch_all_payments':
    case 'fetch_order_payments': return r.items.map(payment);
    case 'fetch_all_refunds': return r.items.map(x => row([typed(x.id, 'rfnd')], [typed(x.payment_id, 'pay')]));
    case 'webhook_deliveries': return r.items.map(x => row([typed(x.event_id, 'evt')],
      [typed(x.entity_id, eventEntity.get(x.event))]));
    case 'list_messages': return r.items.map(x => row([typed(x.id, 'msg')], [orderText(x.order_ref)]));
    case 'list_deploys': return r.map(x => row([Number.isSafeInteger(x.id) && 'deploy:' + x.id]));
    case 'search_plugin_issues': return r.items.map(x => row([Number.isSafeInteger(x.number) && 'issue:' + x.number]));
    case 'ga4_run_report': {
      const date = Array.isArray(r.dimensionHeaders) ? r.dimensionHeaders.findIndex(h => h?.name === 'date') : -1;
      return (r.rows ?? []).map(x => {
        const day = date >= 0 && Array.isArray(x.dimensionValues) && x.dimensionValues[date]?.value;
        return row([typeof day === 'string' && /^\d{8}$/.test(day)
          && 'ga4:' + day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6)]);
      });
    }
    default: return [];
  }
}

// A WooCommerce order anchors external IDs. Stop at each anchor so a
// conflicting identifier cannot carry a link through to another transaction.
// An ID several orders claim is uncertain. One that no order claims is not.
export function orderLinks(rows) {
  const edges = new Map(), owners = new Map(), mentions = new Map();
  function connect(a, b) {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  }
  for (const { refs, links } of rows) {
    const [first, ...others] = refs;
    if (!first) continue;
    // A reused refund, event or message ID must never join two payments.
    if (/^(rfnd|evt|msg)_/.test(first)) {
      if (!mentions.has(first)) mentions.set(first, new Set());
      for (const link of links) mentions.get(first).add(link);
      continue;
    }
    for (const id of [...others, ...links]) {
      connect(first, id);
      connect(id, first);
    }
  }
  for (const start of edges.keys()) {
    if (start.startsWith('order:') || owners.has(start)) continue;
    const group = new Set([start]), anchors = new Set();
    for (const id of group) for (const next of edges.get(id)) {
      if (next.startsWith('order:')) anchors.add(next);
      else group.add(next);
    }
    const link = { order: anchors.size === 1 ? [...anchors][0] : null, uncertain: anchors.size > 1 };
    for (const id of group) owners.set(id, link);
  }
  return function link(ref) {
    if (ref.startsWith('order:')) return { order: ref, uncertain: false };
    // The only chain of mentions is event -> refund -> payment.
    const links = mentions.get(ref);
    if (links) return links.size === 1 ? link([...links][0]) : { order: null, uncertain: links.size > 1 };
    return owners.get(ref) ?? { order: null, uncertain: false };
  };
}

export function orderAssociations(head, targets, invocations) {
  const calls = invocations.flatMap(send => send.calls.map(call => ({
    send: send.seq, call: call.seq, tool: call.tool, outcome: call.outcome, status: call.status, returned: call.returned,
    requested: unique(requested(call)), aggregate: aggregate.has(call.tool),
    records: records(call), delivery: call.delivery, included_in: call.included_in, replies: call.replies,
  })));
  const link = orderLinks(calls.flatMap(c => c.records)), owner = ref => link(ref).order;
  const associate = ref => ({ ref, order: owner(ref) });
  for (const call of calls) {
    call.requested = call.requested.map(associate);
    call.records = call.records.map((record, index) => ({ ...record, index,
      order: record.refs.length ? owner(record.refs[0]) : null }));
    // A price preview names the requested set only. Its total cannot identify
    // which members contributed, even when the count matches a nearby page.
    call.targets = unique([...call.requested, ...call.records].map(r => r.order)).filter(id => targets.includes(id));
  }
  // Match the citation to every returned occurrence, never to a linked ID
  // or to the argument of an unanswered call. Delivery stays on each call.
  const occurrences = new Map();
  for (const { call, outcome, records } of calls) for (const { refs, index } of records) {
    for (const ref of refs) {
      if (!occurrences.has(ref)) occurrences.set(ref, []);
      occurrences.get(ref).push({ call, outcome, index });
    }
  }
  const citations = invocations.flatMap(send => {
    const note = send.notes.find(n => n.type === 'proposal');
    const proposal = send.proposal?.final;
    if (!note || !proposal) return [];
    const sides = Array.isArray(proposal.side_findings) ? proposal.side_findings : [];
    return [proposal, ...sides].flatMap((source, i) => !Array.isArray(source?.evidence_ids) ? []
      : source.evidence_ids.flatMap((ref, index) => typeof ref === 'string' && valid.test(ref)
        ? [{ ...associate(ref), proposal: note.seq, call: note.call, side: i ? i - 1 : null, index,
          returns: occurrences.get(ref) ?? [] }] : []));
  });
  return { head, targets, citations, calls };
}
