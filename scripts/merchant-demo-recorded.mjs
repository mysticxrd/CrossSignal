// Writes the merchant demo's two recorded incidents, each from the log of the run that its ticket's rule chose (10 and 13).
// What follows, each decision on the first and changing nothing on the second, comes from the simulator (tickets 11 and
// 14). Code works out the alert, evidence and proposal, or that there is none, from the log and its store. Only
// the words below are ours. The committed log is a masked copy (e1/export.mjs): its customers are made up, but a made-up
// phone number can be somebody's. The project replays and reads evidence only from an original, so `--log` does both
// there. Without it, the evidence is the committed one, and must agree with the results in the masked log.
// Usage: node scripts/merchant-demo-recorded.mjs [--second] [--check | --log <the original log>]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { knownValues, leaks, maskLog } from '../e1/export.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { storeTime } from '../e1/world.mjs';
import { runBranch } from '../merchant-demo/branches.mjs';
import { historyOf } from '../merchant-demo/history.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { STORES, checkRun, demoStore, draftIncident } from '../merchant-demo/recording.mjs';
import { LIVE_CARD } from './e1-batch.mjs';

const at = path => fileURLToPath(new URL(`../merchant-demo/${path}`, import.meta.url));

// In the order of each one's main call, the first of its `tools`, which are the calls in the log it stands for. The first
// call of all read the store's revenue, which the alert already shows.
const STUCK = [10836, 10839, 10841, 10843, 10846, 10847, 10849].map(id => `record:order:${id}`);
const STUCK_STEPS = [
  { id: 'records', tools: ['compare_records'], checked: 'Store orders against Razorpay payments', why: 'The store and Razorpay should agree on who has paid.',
    learned: 'Seven orders worth ₹27,247.47 are paid in Razorpay and still unpaid in the store.', claims: ['c4', 'c3'] },
  { id: 'payments', tools: ['payment_outcomes', 'store_revenue'], checked: 'Payments taken by Razorpay', why: 'If customers were paying less, Razorpay would have taken less money too.',
    learned: 'Razorpay took ₹3,60,078.72, against ₹4,48,072.53 a week earlier. That is less, but more than the ₹3,32,831.25 the store counted.', claims: ['c7', 'c8', 'c1'] },
  { id: 'messages', tools: ['webhook_delivery_stats'], checked: 'The messages Razorpay sends the store', why: 'The store marks an order paid when Razorpay tells it to.',
    learned: '13 “order paid” messages had not reached the store. In the same hours a week earlier, none were missing.', claims: ['c5', 'c6'] },
  { id: 'visits', tools: ['ga4_run_report'], checked: 'Website visits', why: 'Fewer visitors would mean fewer sales.',
    learned: 'There were 4,063 visits on 17 November and 1,811 so far on 18 November. That day was not over, so the two cannot be compared fairly.', claims: ['record:ga4:2026-11-17', 'record:ga4:2026-11-18'] },
  { id: 'orders', tools: ['wc_list_orders', 'wc_get_order'], checked: 'The unpaid orders themselves', why: 'To see which orders are stuck, and since when.',
    learned: 'All seven were still marked pending. The first was placed at 09:01 on 18 November.', claims: STUCK },
];
const STUCK_FINDINGS = [
  { id: 'stuck-orders', text: 'Seven orders were paid in Razorpay but are still unpaid in your store.', claim: 'c4' },
  { id: 'stuck-value', text: 'Together they are worth ₹27,247.47.', claim: 'c3' },
  { id: 'messages', text: '13 “order paid” messages from Razorpay had not reached your store.', claim: 'c5' },
  { id: 'cause', text: 'Razorpay’s messages stopped reaching your store at about 09:00 that day, so it was never told about these payments. The investigation called this a delay.', claim: 'cause' },
  { id: 'why-messages', text: 'Why the messages stopped arriving, and whether they will arrive later.', claim: null },
  { id: 'rest-of-gap', text: 'Why the other ₹87,993.81 is missing. Razorpay also took less than a week earlier, and nothing checked explains it.', claim: null },
];

const COUPONS = ['msg_tfgNGd6KWD4QVR', 'msg_I9ZLMj1OcMj7wg', 'msg_EDw6iqa6bmJtLm', 'msg_6gr1SIUgolb2rU'].map(id => `record:${id}`);
const FEWER_STEPS = [
  { id: 'records', tools: ['compare_records', 'store_revenue', 'late_authorizations'], checked: 'Store orders against Razorpay payments', why: 'Razorpay could be holding money for orders that the store still calls unpaid.',
    learned: 'The two agree. The store counted 39 paid orders, and Razorpay took 39 payments. Two more orders failed, and so did their payments.', claims: ['c2', 'c4', 'c3'] },
  { id: 'visits', tools: ['ga4_run_report'], checked: 'Website visits and checkouts', why: 'Fewer visitors would mean fewer sales.',
    learned: 'Your store had 2,393 visits, against 3,809 a week earlier. Checkouts fell from 163 to 92.', claims: ['record:ga4:2026-11-18', 'record:ga4:2026-11-11'] },
  { id: 'messages', tools: ['webhook_delivery_stats', 'webhook_deliveries'], checked: 'The messages Razorpay sends the store', why: 'The store marks an order paid when Razorpay tells it to.',
    learned: 'All 39 “order paid” messages arrived at the first attempt.', claims: ['c5'] },
  { id: 'changes', tools: ['list_deploys'], checked: 'Recent changes to the website', why: 'A change to the site can break the checkout.',
    learned: 'The last change went live on 12 November, six days before the drop.', claims: ['record:deploy:1840000102'] },
  { id: 'customers', tools: ['list_messages'], checked: 'Messages from customers', why: 'Customers often notice a problem first.',
    learned: 'Between 15 and 18 November, four customers wrote that the checkout refused their coupon code.', claims: COUPONS },
];
const FEWER_FINDINGS = [
  { id: 'visits', text: 'Your store had 2,393 visits on 18 November.', claim: 'record:ga4:2026-11-18' },
  { id: 'visits-before', text: 'It had 3,809 visits on the same day a week earlier.', claim: 'record:ga4:2026-11-11' },
  { id: 'orders', text: 'It had 39 paid orders, against 64 a week earlier.', claim: 'c2' },
  { id: 'messages', text: 'Razorpay told your store about all 39 at the first attempt.', claim: 'c5' },
  { id: 'cause', text: 'Your store probably took less money because fewer people visited it.', claim: 'cause' },
  { id: 'coupons', text: 'Your checkout may be refusing coupon codes that customers expect to work. If those codes should be working now, check them yourself.', claim: 'side_finding:1' },
  { id: 'why-fewer', text: 'Why fewer people visited your store on 18 November.', claim: null },
  { id: 'coupon-sales', text: 'Whether those coupon codes were meant to work, and whether they cost you any sales.', claim: null },
];

export const INCIDENTS = {
  first: { store: STORES.first, log: at('recordings/paid-but-pending.jsonl'), file: at('incidents/paid-but-pending-recorded.json'),
    title: 'Seven orders were paid, but the store still says unpaid', steps: STUCK_STEPS, findings: STUCK_FINDINGS },
  second: { store: STORES.second, log: at('recordings/no-change.jsonl'), file: at('incidents/no-change-recorded.json'),
    title: 'Fewer people visited the store, and the investigation found nothing in it to repair', steps: FEWER_STEPS, findings: FEWER_FINDINGS },
};

export async function recorded({ store: spec, log, file, title, steps, findings }, path = log) {
  const store = demoStore(spec), draft = draftIncident(path, { store, card: loadPriceCard(LIVE_CARD) }), { events } = verifyChain(readFileSync(path, 'utf8')), [{ masked }] = events;
  // The incident names the original, as the masked copy's header does.
  if (masked) { draft.source.investigation.log_sha256 = masked.original_sha256; draft.evidence = JSON.parse(readFileSync(file, 'utf8')).evidence; }
  await prepare(draft, { spec, store, events });
  return { ...draft, title, steps: steps.map(({ id, checked, why, learned, claims }) => ({ id, checked, why, learned, claims })), findings };
}
export const recordedText = async (incident, path) => `${JSON.stringify(await recorded(incident, path), null, 1)}\n`;

// The store's own week, and what follows an approval and a rejection, or changing nothing, each carried out on its own copy of the store. The 48
// hours start at the alert, as the page says. The second run asked to look again a day later, so its own watch did.
async function prepare(draft, { spec, store, events }) {
  const from = { proposal: events.find(e => e.type === 'proposal').arguments, starts_at: events.find(e => e.type === 'decision').approval.world_state_hash,
    follows: draft.source.investigation.log_sha256 };
  draft.source.consequences = { kind: 'simulated', world_version: store.key.world_version };
  draft.history = await historyOf(store);
  for (const [name, approved] of draft.proposal ? [['approve', true], ['reject', false]] : [['monitor', true]]) draft.branches[name] = await runBranch({ ...from, store: demoStore(spec), approved });
}

// The calls in a log that returned a result, in order: [{ seq, tool, result }].
export function returned(path) {
  const { ok, events } = verifyChain(readFileSync(path, 'utf8'));
  if (!ok) throw new Error('the log is broken');
  const outcomes = new Map(events.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
  return events.filter(e => e.type === 'call_intent' && outcomes.get(e.seq)?.result).map(({ seq, tool }) => ({ seq, tool, result: JSON.parse(outcomes.get(seq).result).result })).filter(c => c.result);
}

// What the evidence says that the log's results do not: every calculated figure and every record, by id.
export function unsupported({ claims, records }, calls) {
  const results = tool => calls.filter(c => c.tool === tool).map(c => c.result), paise = amount => Math.round(Number(amount) * 100);
  const figure = ({ report, working: { measure, filters, periods, totals } }) => periods.every(({ from, to }, i) => results(report).some(result => {
    const when = ['window', 'week_before'].find(w => result[w].from === from && result[w].to === to);
    const total = result.rows.filter(row => filters.every(f => row[f.key] === f.value)).reduce((sum, row) => sum + paise(row[when]?.[measure]), 0);
    return total === paise(totals[i].replace(/[₹,]/g, ''));
  }));
  // The investigation opened two of the seven orders on their own, and read the rest from the store's list.
  const orders = [...results('wc_list_orders').flat(), ...results('wc_get_order').map(r => r.order)];
  const items = tool => results(tool).flatMap(r => r.items), stamp = at => storeTime(typeof at === 'string' ? Date.parse(at) / 1000 : at).replace('T', ' ').slice(0, 19);
  // Google's names for what the evidence keeps of a website day. A day must be in a report by date.
  const MEASURES = { sessions: ['sessions', Number], checkouts: ['checkouts', Number], purchases: ['ecommercePurchases', Number], purchase_paise: ['purchaseRevenue', paise] };
  const day = (id, f) => ({ rows, metricHeaders, metadata }) => rows.some(row => `ga4:${row.dimensionValues[0].value.replace(/(....)(..)(..)/, '$1-$2-$3')}` === id && Object.entries(f).every(([name, value]) => {
    if (name === 'currency') return metadata.currencyCode === value;
    const [metric, read] = MEASURES[name], i = metricHeaders.findIndex(m => m.name === metric);
    return i >= 0 && read(row.metricValues[i].value) === value;
  }));
  const seen = {
    order: (id, f) => orders.some(o => `order:${o.id}` === id && o.status === f.status && paise(o.total) === f.amount_paise && o.date_created.replace('T', ' ') === f.created_at),
    traffic_day: (id, f) => results('ga4_run_report').some(day(id, f)),
    webhook: (id, f) => results('webhook_deliveries').some(r => r.items.some(i => i.event_id === id && i.event === f.event && i.status === f.status)),
    payment: (id, f) => items('fetch_all_payments').some(p => p.id === id && p.status === f.status && p.captured === f.captured && p.amount === f.amount_paise && p.amount_refunded === f.refunded_paise && p.method === f.method && stamp(p.created_at) === f.created_at),
    message: (id, f) => items('list_messages').some(m => m.id === id && stamp(m.created_at) === f.created_at),
    deploy: (id, f) => results('list_deploys').flat().some(d => `deploy:${d.id}` === id && stamp(d.created_at) === f.created_at),
    issue: (id, f) => items('search_plugin_issues').some(i => `issue:${i.number}` === id && i.state === f.status && i.html_url === f.page && stamp(i.created_at) === f.created_at),
  };
  return [...claims.filter(c => c.label === 'calculated' && !figure(c)), ...records.filter(r => !r.observations.every(o => seen[r.kind]?.(r.id, o.fields)))].map(x => x.id);
}

// Writes the masked copy, only of a log that passes the checks, holds nothing private once masked and agrees with the incident.
async function keep(incident, path) {
  const failed = (await checkRun(path, { store: demoStore(incident.store), card: loadPriceCard(LIVE_CARD), system: PROMPTS.v4 })).filter(c => !c.ok);
  if (failed.length) throw new Error(`the log fails a check: ${failed.map(c => c.check).join('; ')}`);
  const bytes = readFileSync(path), { events, head } = verifyChain(bytes.toString('utf8')), { text } = maskLog(events, { head, sha256: sha256(bytes) });
  const found = leaks(text, { known: knownValues(events) });
  if (found.length) throw new Error(`${found.length} private values survive the mask`);
  const made = await recordedText(incident, path);
  writeFileSync(incident.log, text);
  writeFileSync(incident.file, made);
  if (await recordedText(incident) !== made) throw new Error('the masked copy gives another incident');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: { second, check, log } } = parseArgs({ options: { second: { type: 'boolean' }, check: { type: 'boolean' }, log: { type: 'string' } } });
  if (check && log) throw new Error('use --check or --log, not both');
  const incident = INCIDENTS[second ? 'second' : 'first'];
  if (log) await keep(incident, log);
  const text = await recordedText(incident), odd = unsupported(JSON.parse(text).evidence, returned(incident.log));
  readIncident(JSON.parse(text));
  if (odd.length) throw new Error(`The log does not support: ${odd.join(', ')}`);
  if (!check) writeFileSync(incident.file, text);
  else if (readFileSync(incident.file, 'utf8').replace(/\r\n/g, '\n') !== text) throw new Error('The recorded incident has drifted: run node scripts/merchant-demo-recorded.mjs, with --second for the second');
}
