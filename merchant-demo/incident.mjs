// The merchant demo's data format, and the one way in: a screen gets an incident from readIncident or not at all. The
// file holds facts. Every label, total and verdict is worked out here, and a file that carries one is refused, so an
// example written by hand cannot call itself confirmed, recovered or a recorded AI investigation.
//
// It checks that an incident agrees with itself. It cannot know that a recording's details are true (that needs the
// run log, ticket 10) or that the words beside a claim are fair to it (a person reads those).
import { watchVerdict } from '../e1/watch.mjs';

export const FORMAT = 'crosssignal-merchant-demo-v1';
const DAY = 86400, WEEK = 7 * DAY;

// How a claim was made (e1/merchant-claims.mjs), in the merchant's words. A finding with no claim is unknown.
const STANDING = { recorded: 'confirmed', calculated: 'confirmed', inferred: 'likely', unchecked: 'unknown', unknown: 'unknown' };

const need = (ok, reason) => { if (!ok) throw new Error(`merchant incident: ${reason}`); };
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTime = v => Number.isSafeInteger(v) && v > 0;
const isPaise = v => Number.isSafeInteger(v) && v >= 0;
const isId = v => typeof v === 'string' && /^[a-z][a-z0-9-]{0,59}$/.test(v);
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
// Store time as the evidence writes it: IST, which sorts as text.
const storeTime = unix => new Date((unix + 19800) * 1000).toISOString().slice(0, 19).replace('T', ' ');
const sum = list => list.reduce((total, n) => total + n, 0);
const unique = (list, what) => need(new Set(list).size === list.length, `${what} is repeated`);

// Exactly these fields: a missing one is incomplete, and an extra one is something no screen knows to show.
function fields(value, names, where) {
  need(isObject(value), `${where} is not an object`);
  for (const name of names) need(Object.hasOwn(value, name), `${where} has no ${name}`);
  for (const name of Object.keys(value)) need(names.includes(name), `${where} has an unknown field ${name}`);
}
function list(value, where, least = 1) {
  need(Array.isArray(value) && value.length >= least, `${where} needs ${least} or more`);
  return value;
}
const words = (value, where) => need(typeof value === 'string' && value.trim() !== '', `${where} has no words`);

// What each part of an incident is. Only a recording names a model, a date and its log, and it must name all three.
const INVESTIGATION = { fictional: [], recorded: ['model', 'recorded_on', 'log_sha256'] };
const CONSEQUENCES = { fictional: [], simulated: ['world_version'] };
function kindOf(value, kinds, where) {
  need(isObject(value) && Object.hasOwn(kinds, value.kind), `${where} is neither ${Object.keys(kinds).join(' nor ')}`);
  fields(value, ['kind', ...kinds[value.kind]], where);
  return value.kind;
}
// `decides` is whether the visitor has a decision to make: with nothing proposed there is none to speak of.
function disclosureOf(source, prepared, decides) {
  fields(source, ['investigation', 'consequences'], 'source');
  const { investigation, consequences } = source;
  const recorded = kindOf(investigation, INVESTIGATION, 'source.investigation') === 'recorded';
  if (recorded) {
    words(investigation.model, 'source.investigation.model');
    need(isDate(investigation.recorded_on), 'source.investigation.recorded_on is not a date');
    need(/^[0-9a-f]{64}$/.test(investigation.log_sha256), 'source.investigation.log_sha256 is not a sha256');
  }
  const simulated = kindOf(consequences, CONSEQUENCES, 'source.consequences') === 'simulated';
  if (simulated) words(consequences.world_version, 'source.consequences.world_version');
  need(!simulated || recorded, 'source.consequences are simulated, but there is no recording for them to follow');
  return {
    store: 'Simulated store',
    short: `Simulated store. ${recorded ? 'Recorded AI investigation.' : 'Example written by hand.'} No real money moves.`,
    investigation: recorded ? `AI investigation by ${investigation.model}, recorded ${investigation.recorded_on}.` : 'Example investigation written by hand. No AI ran.',
    consequences: !prepared ? `What follows${decides ? ' a decision' : ''} is not prepared yet` : `What follows${decides ? ' each decision' : ''} was ${simulated ? 'prepared in a simulator' : 'written by hand'}`,
  };
}

// The trigger's own record (e1/trigger.mjs triggerRecord), with its figures worked out again.
function checkAlert(alert) {
  fields(alert, ['now', 'dip_window', 'dip_revenue_paise', 'comparison_window', 'comparison_revenue_paise', 'gap_paise', 'gap_pct', 'threshold_pct'], 'alert');
  const { now, dip_window: dip, comparison_window: before, dip_revenue_paise: paise, comparison_revenue_paise: usual } = alert;
  fields(dip, ['from', 'to'], 'alert.dip_window');
  fields(before, ['from', 'to'], 'alert.comparison_window');
  need(isTime(now) && dip.to === now && dip.from === now - DAY, 'alert.dip_window is not the 24 hours before now');
  need(before.from === dip.from - WEEK && before.to === dip.to - WEEK, 'alert.comparison_window is not the same hours a week earlier');
  need(isPaise(paise) && isPaise(usual) && usual > 0, 'alert revenue is not whole paise');
  need(alert.gap_paise === usual - paise, 'alert.gap_paise is not the difference in revenue');
  need(alert.gap_pct === Math.round((usual - paise) * 10000 / usual) / 100, 'alert.gap_pct does not match the revenue');
  need(alert.threshold_pct > 0 && paise * 100 <= usual * (100 - alert.threshold_pct), 'alert is not below its threshold');
}

// What the evidence explorer prepared (e1/merchant-evidence.mjs), whole. Returns its claims by id.
function claimsOf(evidence) {
  need(evidence?.status === 'ready', `evidence is ${evidence?.status ?? 'missing'}`);
  fields(evidence, ['status', 'citations', 'claims', 'records'], 'evidence');
  // An investigation can rest on report figures alone, with no single record cited.
  for (const name of ['citations', 'claims', 'records']) list(evidence[name], `evidence.${name}`, name === 'claims' ? 1 : 0);
  unique(evidence.claims.map(c => c.id), 'an evidence claim id');
  // A record that is named but lost would leave a confirmed finding with nothing to open.
  const held = new Set(evidence.records.map(r => r.id)), holds = ({ records, named_by }) => [...records, ...named_by].every(id => held.has(id));
  for (const r of evidence.records) need(r.observations.length > 0 && r.related.every(({ id }) => held.has(id)), `evidence record ${r.id} is incomplete`);
  for (const c of evidence.citations) need(holds(c), `evidence citation ${c.ref} names a record that is not there`);
  for (const c of evidence.claims) {
    need(Object.hasOwn(STANDING, c.label), `evidence claim ${c.id} has an unknown label`);
    if (c.kind !== 'record') need(c.context.every(i => i < evidence.citations.length), `evidence claim ${c.id} names a citation that is not there`);
    // "This order has no payments" is recorded with no record to show.
    else need(holds(c) && (c.label === 'recorded') === (c.state === 'no_payments' || c.records.length > 0), `evidence claim ${c.id} names a record that is not there`);
  }
  return new Map(evidence.claims.map(c => [c.id, c]));
}

// Paid revenue in the evidence, over the alert's own windows, must agree with the alert: the two are shown side by side.
// A figure read from paid orders of one status holds a part of it, which can only be checked for being too much.
function checkRevenue(alert, claims) {
  const expected = { window: [alert.dip_window, alert.dip_revenue_paise], week_before: [alert.comparison_window, alert.comparison_revenue_paise] };
  for (const { id, report, working } of claims.values()) {
    if (report !== 'store_revenue' || working?.measure !== 'inr') continue;
    const isPaid = ({ key, value }) => key === 'orders' && value === 'paid';
    const whole = (working.whole ?? working.filters).every(isPaid), rows = working.rows.filter(r => r.group.some(isPaid));
    working.periods.forEach(({ name, from, to }, i) => {
      const [span, paise] = expected[name];
      if (from !== storeTime(span.from) || to !== storeTime(span.to)) return;
      const shown = sum(rows.map(r => inPaise(r.values[i])));
      need(whole ? shown === paise : shown <= paise, `alert revenue is not what evidence claim ${id} says`);
    });
  }
}

// Whether a payment was captured in [from, to), as the trigger counts revenue (e1/trigger.mjs): true, false, or null
// when the evidence cannot say. Razorpay's payment tells when it was created, never when it was captured. Two webhook
// events do: payment.captured, about the payment, and order.paid, about its Razorpay order (the one the simulated store
// sends, e1/webhook.mjs). Without one time they agree on, capture lies between the last look that found it not captured
// (or its creation) and the first that found it captured.
function capturedWithin({ from, to }, payment, records) {
  const start = storeTime(from), end = storeTime(to), looks = payment.observations, first = looks.findIndex(o => o.fields.captured === true);
  const about = { 'payment.captured': payment.id, 'order.paid': looks.at(-1).fields.razorpay_order };
  const told = new Set(records.filter(r => r.kind === 'webhook').map(r => r.observations.at(-1).fields)
    .filter(f => f.about && f.about === about[f.event] && f.created_at).map(f => f.created_at));
  if (told.size === 1) return [...told].every(at => at >= start && at < end);
  // A look that could not read the flag says nothing. One made as the window closed saw only what came before it.
  const after = looks.slice(0, first).findLast(o => o.fields.captured === false && o.at)?.at ?? looks[first].fields.created_at, before = looks[first].at;
  if (after && before && after >= start && before <= end) return true;
  return (before && before < start) || (after && after >= end) ? false : null;
}

// Whether the evidence shows a message from Razorpay that did not reach the store: a failed delivery it cites, or a
// figure code worked out from the delivery report. One that failed before the drop says nothing about it,
// and a report that also covers earlier days cannot say when its failures were.
function missedMessage({ claims, records }, dip) {
  const start = storeTime(dip.from), end = storeTime(dip.to), during = at => Boolean(at) && at >= start && at <= end;
  return records.some(({ kind, observations }) => kind === 'webhook' && observations.at(-1).fields.status === 'failed'
      && (during(observations.at(-1).fields.created_at) || during(observations.at(-1).fields.last_attempt_at)))
    || claims.some(({ label, report, working }) => label === 'calculated' && report === 'webhook_delivery_stats' && working.measure === 'not_delivered'
      && working.periods.some(({ name, from, to }, i) => name === 'window' && from >= start && to <= end && !['0', null].includes(working.totals[i])));
}

const paymentsOf = record => record?.related.filter(r => r.id.startsWith('pay_')) ?? [];

const inPaise = text => Math.round(Number(text.replace(/[₹,]/g, '')) * 100);
// What a report says of exactly these hours, read as they ended, for the rows that these filters and no others pick.
const totalsOf = (claims, { from, to }, report, measure, filters) => claims.filter(({ label, report: name, working: w }) => label === 'calculated' && name === report
  && w.measure === measure && w.as_of === storeTime(to) && w.filters.length === Object.keys(filters).length && w.filters.every(({ key, value }) => filters[key] === value))
  .flatMap(({ working: w }) => w.periods.flatMap((p, i) => p.name === 'window' && p.from === storeTime(from) && p.to === storeTime(to) ? [w.totals[i]] : []));

// Whether the report that compares the two systems proves, with no payment opened, that Razorpay captured the money for
// every proposed order during the dip (the owner's choice for the first recording, ticket 10). The orders are pending,
// were placed in the dip and were read when it ended, and the report of the same hours, made at that moment, counts
// exactly as many pending orders with a captured payment, worth exactly as much. It is for an investigation that opened
// no payment: one that looked and found something else, or nothing, is judged by what it found. The rupees are the store's
// order totals, so it cannot show a payment of another amount or a partial refund.
function provenByReport(orders, { citations, claims, records }, dip) {
  if ([...citations, ...claims].some(c => c.state === 'no_payments')) return false;
  if (orders.some(({ id }) => paymentsOf(records.find(r => r.id === `order:${id}`)).length)) return false;
  const start = storeTime(dip.from), end = storeTime(dip.to);
  const says = measure => totalsOf(claims, dip, 'compare_records', measure, { woocommerce_status: 'pending', razorpay_status: 'captured' });
  const only = (totals, expected) => totals.length > 0 && totals.every(t => t !== null && inPaise(t) === expected);
  return only(says('count'), orders.length * 100) && only(says('inr'), sum(orders.map(o => o.paise))) && orders.every(({ id }) => {
    const { at, fields: seen } = records.find(r => r.id === `order:${id}`)?.observations.at(-1) ?? { fields: {} };
    return at === end && seen.status === 'pending' && seen.created_at >= start && seen.created_at < end;
  });
}

// The fixes the demo can show: marking orders paid, alone or with repairing the connection that should have done it.
// Marking paid is right only for an order still pending whose own payment was captured and kept, both read from the
// latest the evidence saw. Orders with no payment opened can rest on the report instead. The repair is "repair", never "turn back on": Razorpay lists a webhook as active for its
// first day of failures. It helps later orders, so it adds nothing to the rupees.
const ACTIONS = ['repair_connection', 'mark_orders_paid'];
function readProposal(proposal, evidence, dip) {
  if (proposal === null) return { proposal, explained: 0, untimed: 0 };
  fields(proposal, ['actions', 'orders'], 'proposal');
  for (const action of list(proposal.actions, 'proposal.actions')) need(ACTIONS.includes(action), `proposal action ${action} is not one the demo can show`);
  unique(proposal.actions, 'a proposal action');
  need(proposal.actions.includes('mark_orders_paid'), 'proposal.actions marks no orders paid, which the demo cannot show');
  need(!proposal.actions.includes('repair_connection') || missedMessage(evidence, dip), 'proposal repairs a connection that no evidence shows failing');
  const latest = id => evidence.records.find(r => r.id === id)?.observations.at(-1).fields;
  let explained = 0, untimed = 0;
  const matched_by = provenByReport(list(proposal.orders, 'proposal.orders'), evidence, dip) ? 'report' : 'payments';
  for (const o of proposal.orders) {
    fields(o, ['id', 'paise'], 'proposal order');
    need(isTime(o.id), `order ${o.id} is not an order number`);
    const record = evidence.records.find(r => r.id === `order:${o.id}`), seen = latest(record?.id);
    need(seen, `order ${o.id} has no evidence`);
    need(seen.status === 'pending', `order ${o.id} is ${seen.status} in the evidence, not pending`);
    need(isPaise(o.paise) && seen.amount_paise === o.paise, `order ${o.id} is worth a different amount in the evidence`);
    if (matched_by === 'report') { explained += o.paise; continue; }
    const payment = paymentsOf(record).filter(r => !r.uncertain).find(({ id }) => {
      const p = latest(id);
      return p.status === 'captured' && p.captured === true && p.refunded_paise === 0 && p.amount_paise === o.paise;
    });
    need(payment, `order ${o.id} has no captured payment of its amount in the evidence`);
    // Only money paid during the dip can be part of the gap. An older stuck order is worth fixing but explains none of it.
    const during = capturedWithin(dip, evidence.records.find(r => r.id === payment.id), evidence.records);
    if (during) explained += o.paise;
    else if (during === null) untimed += o.paise;
  }
  unique(proposal.orders.map(o => o.id), 'a proposal order');
  const leaves_connection = !proposal.actions.includes('repair_connection') && missedMessage(evidence, dip);
  return { proposal: { ...proposal, recoverable_paise: sum(proposal.orders.map(o => o.paise)), matched_by, leaves_connection }, explained, untimed };
}

// The gap in three parts that add up to it: what the proposed orders explain, what they may explain, and what they do
// not. With no proposal none of it is explained, so stuck orders that a finding mentions but no fix covers count as
// unexplained too.
function splitGap(gap, { explained, untimed }) {
  const explained_paise = Math.min(gap, explained), untimed_paise = Math.min(gap - explained_paise, untimed);
  return { explained_paise, untimed_paise, unexplained_paise: gap - explained_paise - untimed_paise };
}

// A follow-up window beside what is usual at those hours: the average of its earlier weeks, and how far below that it is
// (negative when above). Both are null with no earlier week. The verdict never uses them, as an average is rounded.
function besideUsual(w) {
  const total = sum(w.weeks.map(week => week.revenue_paise)), n = w.weeks.length;
  return { ...w, usual_paise: n ? Math.round(total / n) : null, below_pct: total ? Math.round((total - w.revenue_paise * n) * 10000 / total) / 100 : null };
}

// Orders as the dashboard lists them, oldest first and each once.
function ordersOf(orders, names, where) {
  list(orders, where, 0).forEach((o, i) => {
    fields(o, ['id', 'placed_at', 'paise', ...names], `${where} order`);
    need(isTime(o.id) && isTime(o.placed_at) && isPaise(o.paise) && o.paise, `${where} order ${o.id} has no number, time or worth`);
    need(!i || o.placed_at >= orders[i - 1].placed_at, `${where} is not in the order it was placed`);
  });
  unique(orders.map(o => o.id), `${where} order`);
  return orders;
}

// What the store and Razorpay can say about one order: the dashboard's groups. Anything else is refused, not guessed at.
const isPaid = o => o.status === 'processing' && o.payment === 'captured', isStuck = o => o.status === 'pending' && o.payment === 'captured';
const isUnpaid = o => ['pending', 'failed'].includes(o.status) && [null, 'created', 'failed'].includes(o.payment);

// A day beside the week before: how far below it (negative when above), and whether the alert's own rule holds for it.
function besideWeekBefore(day, { threshold_pct }) {
  const now = day.revenue_paise, before = day.week_before.revenue_paise;
  return { ...day, below_pct: before ? Math.round((before - now) * 10000 / before) / 100 : null, crossed: before > 0 && now * 100 <= before * (100 - threshold_pct) };
}

// The seven days that end at the alert, and the orders placed in the last of them (merchant-demo/history.mjs), or null for
// an example with none. The last day is the alert's, so a chart, a list and the alert can never show different money.
// `proposed` has when the evidence saw each order placed.
function readHistory(history, alert, proposed, simulated) {
  need(history !== null || !simulated, 'history is missing, though the store it came from is known');
  if (history === null) return null;
  fields(history, ['days', 'orders'], 'history');
  need(Array.isArray(history.days) && history.days.length === 7, 'history.days are not seven');
  const count = (side, where) => need(isPaise(side.revenue_paise) && Number.isSafeInteger(side.paid_orders) && side.paid_orders >= 0
    && !side.paid_orders === !side.revenue_paise, `${where} is not a number of paid orders and their worth`);
  const days = history.days.map((day, i) => {
    const where = `history day ${i + 1}`, from = alert.now - (7 - i) * DAY;
    fields(day, ['from', 'to', 'revenue_paise', 'paid_orders', 'week_before'], where);
    fields(day.week_before, ['revenue_paise', 'paid_orders'], `${where} week_before`);
    need(day.from === from && day.to === from + DAY, `${where} is not the 24 hours ending ${6 - i} days before the alert`);
    count(day, where);
    count(day.week_before, `${where} week_before`);
    return besideWeekBefore(day, alert);
  });
  const last = days.at(-1), orders = ordersOf(history.orders, ['status', 'payment'], 'history.orders');
  need(last.revenue_paise === alert.dip_revenue_paise && last.week_before.revenue_paise === alert.comparison_revenue_paise, 'history does not end with the alert\'s own revenue');
  for (const o of orders) {
    need(o.placed_at >= last.from && o.placed_at < last.to, `history order ${o.id} was not placed in the alert's 24 hours`);
    need(isPaid(o) || isStuck(o) || isUnpaid(o), `history order ${o.id} is ${o.status} with payment ${o.payment}, which the demo cannot show`);
  }
  const paid = orders.filter(isPaid);
  need(paid.length === last.paid_orders && sum(paid.map(o => o.paise)) === last.revenue_paise, 'history orders do not add up to the last day');
  // The stuck orders are the proposed ones. Only a proposed order placed before the last day is not in the list.
  for (const { id, paise, placed } of proposed) {
    const o = orders.find(o => o.id === id);
    need(o ? isStuck(o) && o.paise === paise && storeTime(o.placed_at) === placed : placed < storeTime(last.from), `history order ${id} is not the stuck order the proposal names`);
  }
  for (const { id } of orders.filter(isStuck)) need(proposed.some(o => o.id === id), `history order ${id} is stuck, but nobody proposed it`);
  return { days, orders: orders.map(o => ({ ...o, group: isPaid(o) ? 'counted' : isStuck(o) ? 'stuck' : 'unpaid' })) };
}

// What Razorpay took in the alert's 24 hours: how many payments, and their worth only where the investigation has Razorpay's
// own total. That total must be what the paid orders of those hours add up to, counted by the store or not, so that the two
// records can be drawn one under the other. A proposed order from an earlier day is not in the history, and may be in the total,
// so with one of those there is nothing to compare.
function readTook({ orders }, { claims }, dip, proposed) {
  const paid = orders.filter(o => o.payment === 'captured'), worth = sum(paid.map(o => o.paise)), whole = proposed.every(({ id }) => orders.some(o => o.id === id));
  const told = whole ? totalsOf(claims, dip, 'payment_outcomes', 'inr', { status: 'captured' }) : [];
  need(told.every(t => t !== null && inPaise(t) === worth), 'Razorpay\'s total in the evidence is not what the paid orders in the history add up to');
  return { payments: paid.length, paise: told.length ? worth : null };
}

// The follow-up's two days in the history's shape, so that a chart can carry on from the alert, or null when they do not
// start at it. The week before is the history's own first two days. A newly stuck order is in the day it was placed, and one
// placed before the alert is in the first.
function followUpDays(windows, newly_stuck, history, alert, where) {
  if (!history || windows[0]?.from !== alert.now) return null;
  return windows.map(({ from, to, revenue_paise, weeks }, i) => {
    const before = history.days[i], week = weeks.find(week => week.from === before.from);
    need(!week || week.revenue_paise === before.revenue_paise, `${where} window ${i + 1} and the history disagree about the week before`);
    const stuck = newly_stuck.filter(o => o.placed_at < to && (!i || o.placed_at >= from));
    return { ...besideWeekBefore({ from, to, revenue_paise, week_before: { revenue_paise: before.revenue_paise, paid_orders: before.paid_orders } }, alert), stuck: { orders: stuck.length, paise: sum(stuck.map(o => o.paise)) } };
  });
}

// One decision's prepared branch, or null when none was prepared. `applied` holds the orders really changed, and
// `connection_repaired` whether the connection was. `follows` is the log of the recording it was carried out on. `windows`
// are the two 24-hour checks the session's watch makes (e1/watch.mjs), whose rule gives the verdict here too.
function readBranch(branch, name, { orders, history, alert, repairs, follows }) {
  if (branch === null) return null;
  const where = `branches.${name}`, { now } = alert, listed = history?.orders;
  fields(branch, ['follows', 'applied', 'connection_repaired', 'newly_stuck', 'windows'], where);
  const { applied, newly_stuck, windows } = branch;
  need(branch.follows === follows, `${where} does not follow this incident's recording`);
  need(typeof branch.connection_repaired === 'boolean', `${where} does not say whether the connection was repaired`);
  need(!branch.connection_repaired || (name === 'approve' && repairs), `${where} repairs a connection nobody approved repairing`);
  unique(list(applied, `${where}.applied`, 0), `${where}.applied`);
  need(name === 'approve' || applied.length === 0, `${where} changes orders nobody approved`);
  for (const id of applied) need(orders.some(o => o.id === id), `${where} changes order ${id}, which was not proposed`);
  const recovered = sum(orders.filter(o => applied.includes(o.id)).map(o => o.paise));
  need(Array.isArray(windows) && windows.length === (name === 'reject' ? 0 : 2), `${where} needs ${name === 'reject' ? 'no follow-up: rejecting closes the incident' : 'two follow-up windows'}`);
  windows.forEach((w, i) => {
    fields(w, ['from', 'to', 'revenue_paise', 'sale_week', 'weeks'], `${where} window ${i + 1}`);
    need(isTime(w.from) && w.to === w.from + DAY && (i ? w.from === windows[0].to : w.from >= now && w.from <= now + DAY),
      `${where} window ${i + 1} is not ${i ? 'the 24 hours after the first' : '24 hours starting within a day of the alert'}`);
    need(isPaise(w.revenue_paise) && typeof w.sale_week === 'boolean', `${where} window ${i + 1} has no revenue or sale week`);
    need(Array.isArray(w.weeks) && w.weeks.length <= 3, `${where} window ${i + 1} has no earlier weeks to compare with`);
    w.weeks.forEach((week, k) => {
      fields(week, ['from', 'revenue_paise'], `${where} earlier week`);
      const back = (w.from - week.from) / WEEK;
      need(Number.isInteger(back) && back > 0 && (!k || week.from < w.weeks[k - 1].from) && isPaise(week.revenue_paise), `${where} earlier week is not the same hours in an earlier week`);
    });
  });
  // The orders that got stuck after the decision, by the end of the follow-up. With no follow-up nobody looked.
  need((newly_stuck === null) === !windows.length, `${where} ${windows.length ? 'does not say how many new orders got stuck' : 'counts new stuck orders with no follow-up'}`);
  if (newly_stuck) {
    for (const o of ordersOf(newly_stuck, [], `${where}.newly_stuck`)) {
      need(o.placed_at < windows[1].to, `${where} counts order ${o.id} as stuck before it was placed`);
      need(orders.every(({ id }) => id !== o.id), `${where} counts order ${o.id} as newly stuck, but it was stuck at the alert`);
      // One placed before the alert was still unpaid at it.
      const seen = listed?.find(({ id }) => id === o.id);
      need(seen ? seen.group === 'unpaid' && seen.placed_at === o.placed_at && seen.paise === o.paise : !listed || o.placed_at >= now || o.placed_at < now - DAY,
        `${where} counts order ${o.id} as newly stuck, which is not what the history says of it`);
    }
  }
  // An order marked paid counts as revenue at the hour it is marked, so the first window holds it.
  need(!windows.length || windows[0].revenue_paise >= recovered, `${where} recovers more than its first window earned`);
  const changed = applied.length === 0 ? 'none' : applied.length === orders.length ? 'all' : 'some';
  return { ...branch, newly_stuck: newly_stuck && { orders: newly_stuck.length, paise: sum(newly_stuck.map(o => o.paise)), list: newly_stuck }, windows: windows.map(besideUsual), days: followUpDays(windows, newly_stuck, history, alert, where), changed, recovered_paise: recovered, revenue: windows.length ? watchVerdict(windows) : null };
}

// Every order the demo can list, newest first, with the group it is in at the alert, once the fix is approved, and 48 hours
// later. Of the orders placed after the alert only the stuck ones are known, so they are in a group only then.
function ordersOver(orders, { applied, newly_stuck }) {
  const stuck = new Map(newly_stuck.list.map(o => [o.id, o])), known = new Set(orders.map(o => o.id));
  return [...orders.map(({ group, ...o }) => { const fixed = applied.includes(o.id) ? 'counted' : group; return { ...o, groups: { alert: group, fixed, later: stuck.has(o.id) ? 'stuck' : fixed } }; }),
    ...newly_stuck.list.filter(o => !known.has(o.id)).map(o => ({ ...o, groups: { alert: null, fixed: null, later: 'stuck' } }))].sort((a, b) => b.placed_at - a.placed_at || b.id - a.id);
}

// The incident a screen shows: `raw` with its disclosure, each finding's standing, how much of the gap is
// explained, the proposal's total and each branch's results. Throws, naming the first thing wrong.
export function readIncident(raw) {
  fields(raw, ['format', 'id', 'title', 'source', 'alert', 'steps', 'findings', 'evidence', 'history', 'proposal', 'branches'], 'incident');
  need(raw.format === FORMAT, `format is not ${FORMAT}`);
  need(isId(raw.id), 'id is not a short name');
  words(raw.title, 'title');
  const disclosure = disclosureOf(raw.source, isObject(raw.branches) && Object.values(raw.branches).some(branch => branch !== null), raw.proposal !== null);
  checkAlert(raw.alert);
  const claims = claimsOf(raw.evidence);
  checkRevenue(raw.alert, claims);

  for (const step of list(raw.steps, 'steps')) {
    fields(step, ['id', 'checked', 'why', 'learned', 'claims'], 'step');
    need(isId(step.id), 'a step id is not a short name');
    for (const name of ['checked', 'why', 'learned']) words(step[name], `step ${step.id} ${name}`);
    for (const id of list(step.claims, `step ${step.id} claims`)) need(claims.has(id), `step ${step.id} points at no claim ${id}`);
    // A step says what was learned, so a record or a report has to stand behind it.
    need(step.claims.some(id => STANDING[claims.get(id).label] === 'confirmed'), `step ${step.id} has no record or report behind it`);
  }
  unique(raw.steps.map(s => s.id), 'a step id');

  const findings = list(raw.findings, 'findings').map(finding => {
    fields(finding, ['id', 'text', 'claim'], 'finding');
    need(isId(finding.id), 'a finding id is not a short name');
    words(finding.text, `finding ${finding.id}`);
    need(finding.claim === null || claims.has(finding.claim), `finding ${finding.id} points at no claim ${finding.claim}`);
    return { ...finding, standing: finding.claim === null ? 'unknown' : STANDING[claims.get(finding.claim).label] };
  });
  unique(findings.map(f => f.id), 'a finding id');

  const { proposal, ...paid } = readProposal(raw.proposal, raw.evidence, raw.alert.dip_window);
  const simulated = raw.source.consequences.kind === 'simulated';
  const placed = id => raw.evidence.records.find(r => r.id === `order:${id}`).observations.at(-1).fields.created_at;
  const history = readHistory(raw.history, raw.alert, (proposal?.orders ?? []).map(o => ({ ...o, placed: placed(o.id) })), simulated);
  fields(raw.branches, proposal ? ['approve', 'reject'] : ['monitor'], 'branches');
  const at = { orders: proposal?.orders ?? [], history, alert: raw.alert, repairs: Boolean(proposal?.actions.includes('repair_connection')),
    follows: simulated ? raw.source.investigation.log_sha256 : null };
  const branches = Object.fromEntries(Object.entries(raw.branches).map(([name, branch]) => [name, readBranch(branch, name, at)]));
  const after = branches.approve ?? branches.monitor;
  return { ...raw, disclosure, findings, gap: splitGap(raw.alert.gap_paise, paid), took: history && readTook(history, raw.evidence, raw.alert.dip_window, proposal?.orders ?? []), history, proposal, branches, orders: history && after ? ordersOver(history.orders, after) : null };
}
