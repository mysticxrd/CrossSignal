// Writes the merchant demo's recorded incident, merchant-demo/incidents/paid-but-pending-recorded.json, from the log of
// the run that ticket 10's rule chose. What follows each decision comes from the simulator (ticket 11). Code works out the alert, evidence and proposal from the log and its store. Only
// the words below are ours. The committed log is a masked copy (e1/export.mjs): its customers are made up, but a made-up
// phone number can be somebody's. The project replays and reads evidence only from an original, so `--log` does both
// there. Without it, the evidence is the committed one, and must agree with the results in the masked log.
// Usage: node scripts/merchant-demo-recorded.mjs [--check | --log <the original log>]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { knownValues, leaks, maskLog } from '../e1/export.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { runBranch } from '../merchant-demo/branches.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { checkRun, demoStore, draftIncident } from '../merchant-demo/recording.mjs';
import { LIVE_CARD } from './e1-batch.mjs';

export const LOG = fileURLToPath(new URL('../merchant-demo/recordings/paid-but-pending.jsonl', import.meta.url));
export const RECORDED = fileURLToPath(new URL('../merchant-demo/incidents/paid-but-pending-recorded.json', import.meta.url));

// In the order of each one's main call, the first of its `tools`, which are the calls in the log it stands for. The first
// call of all read the store's revenue, which the alert already shows.
const STUCK = [10836, 10839, 10841, 10843, 10846, 10847, 10849].map(id => `record:order:${id}`);
export const STEPS = [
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
const FINDINGS = [
  { id: 'stuck-orders', text: 'Seven orders were paid in Razorpay but are still unpaid in your store.', claim: 'c4' },
  { id: 'stuck-value', text: 'Together they are worth ₹27,247.47.', claim: 'c3' },
  { id: 'messages', text: '13 “order paid” messages from Razorpay had not reached your store.', claim: 'c5' },
  { id: 'cause', text: 'Razorpay’s messages stopped reaching your store at about 09:00 that day, so it was never told about these payments. The investigation called this a delay.', claim: 'cause' },
  { id: 'why-messages', text: 'Why the messages stopped arriving, and whether they will arrive later.', claim: null },
  { id: 'rest-of-gap', text: 'Why the other ₹87,993.81 is missing. Razorpay also took less than a week earlier, and nothing checked explains it.', claim: null },
];

const committed = () => JSON.parse(readFileSync(RECORDED, 'utf8'));

export async function recorded(path = LOG) {
  const store = demoStore(), draft = draftIncident(path, { store, card: loadPriceCard(LIVE_CARD) }), { events } = verifyChain(readFileSync(path, 'utf8')), [{ masked }] = events;
  // The incident names the original, as the masked copy's header does.
  if (masked) { draft.source.investigation.log_sha256 = masked.original_sha256; draft.evidence = committed().evidence; }
  const at = { proposal: events.find(e => e.type === 'proposal').arguments, starts_at: events.find(e => e.type === 'decision').approval.world_state_hash,
    follows: draft.source.investigation.log_sha256 };
  draft.source.consequences = { kind: 'simulated', world_version: store.key.world_version };
  for (const [name, approved] of [['approve', true], ['reject', false]]) draft.branches[name] = await runBranch({ ...at, store: demoStore(), approved });
  return { ...draft, title: 'Seven orders were paid, but the store still says unpaid',
    steps: STEPS.map(({ id, checked, why, learned, claims }) => ({ id, checked, why, learned, claims })), findings: FINDINGS };
}
export const recordedText = async path => `${JSON.stringify(await recorded(path), null, 1)}\n`;

// The calls in a log that returned a result, in order: [{ seq, tool, result }].
export function returned(path = LOG) {
  const { ok, events } = verifyChain(readFileSync(path, 'utf8'));
  if (!ok) throw new Error('the log is broken');
  const outcomes = new Map(events.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
  return events.filter(e => e.type === 'call_intent' && outcomes.get(e.seq)?.result).map(({ seq, tool }) => ({ seq, tool, result: JSON.parse(outcomes.get(seq).result).result })).filter(c => c.result);
}

// What the evidence says that the log's results do not: every calculated figure, order, website day and message, by id.
export function unsupported({ claims, records }, calls = returned()) {
  const results = tool => calls.filter(c => c.tool === tool).map(c => c.result), paise = amount => Math.round(Number(amount) * 100);
  const figure = ({ report, working: { measure, filters, periods, totals } }) => periods.every(({ from, to }, i) => results(report).some(result => {
    const when = ['window', 'week_before'].find(w => result[w].from === from && result[w].to === to);
    const total = result.rows.filter(row => filters.every(f => row[f.key] === f.value)).reduce((sum, row) => sum + paise(row[when]?.[measure]), 0);
    return total === paise(totals[i].replace(/[₹,]/g, ''));
  }));
  // The investigation opened two of the seven orders on their own, and read the rest from the store's list.
  const orders = [...results('wc_list_orders').flat(), ...results('wc_get_order').map(r => r.order)];
  const seen = {
    order: (id, f) => orders.some(o => `order:${o.id}` === id && o.status === f.status && paise(o.total) === f.amount_paise && o.date_created.replace('T', ' ') === f.created_at),
    traffic_day: (id, f) => results('ga4_run_report').some(r => r.rows.some(row => `ga4:${row.dimensionValues[0].value.replace(/(....)(..)(..)/, '$1-$2-$3')}` === id && Number(row.metricValues[0].value) === f.sessions)),
    webhook: (id, f) => results('webhook_deliveries').some(r => r.items.some(i => i.event_id === id && i.event === f.event && i.status === f.status)),
  };
  return [...claims.filter(c => c.label === 'calculated' && !figure(c)), ...records.filter(r => !r.observations.every(o => seen[r.kind]?.(r.id, o.fields)))].map(x => x.id);
}

// Writes the masked copy, only of a log that passes the checks, holds nothing private once masked and agrees with the incident.
async function keep(path) {
  const failed = (await checkRun(path, { store: demoStore(), card: loadPriceCard(LIVE_CARD), system: PROMPTS.v4 })).filter(c => !c.ok);
  if (failed.length) throw new Error(`the log fails a check: ${failed.map(c => c.check).join('; ')}`);
  const bytes = readFileSync(path), { events, head } = verifyChain(bytes.toString('utf8')), { text } = maskLog(events, { head, sha256: sha256(bytes) });
  const found = leaks(text, { known: knownValues(events) });
  if (found.length) throw new Error(`${found.length} private values survive the mask`);
  const incident = await recordedText(path);
  writeFileSync(LOG, text);
  writeFileSync(RECORDED, incident);
  if (await recordedText() !== incident) throw new Error('the masked copy gives another incident');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [option, path] = process.argv.slice(2);
  if (option === '--log') await keep(path);
  const text = await recordedText(), odd = unsupported(JSON.parse(text).evidence);
  readIncident(JSON.parse(text));
  if (odd.length) throw new Error(`The log does not support: ${odd.join(', ')}`);
  if (option !== '--check') writeFileSync(RECORDED, text);
  else if (readFileSync(RECORDED, 'utf8').replace(/\r\n/g, '\n') !== text) throw new Error('The recorded incident has drifted: run node scripts/merchant-demo-recorded.mjs');
}
