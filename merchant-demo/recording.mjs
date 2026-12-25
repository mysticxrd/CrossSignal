// Ticket 10: the first incident's purpose-built store, and what may be said about a recorded investigation of it. The
// store, the runs, the spending limit and the choice rule were written into the ticket before the first run; they are
// repeated here as code. All of it is read from the run's own log. No answer key, grade or evaluation case exists for
// this store, so passing these checks does not say the AI was right about the cause.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { merchantEvidence } from '../e1/merchant-evidence.mjs';
import { readRecording, replayRecording } from '../e1/replay.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { triggerRecord } from '../e1/trigger.mjs';
import { fromStoreTime } from '../e1/world.mjs';
import { FORMAT, readIncident } from './incident.mjs';

export const STORE = Object.freeze({ id: 'merchant-demo-1', now: fromStoreTime('2026-11-18T15:00:00'),
  cause: Object.freeze({ kind: 'webhook_disabled', starts_at: fromStoreTime('2026-11-18T09:00:00') }),
  hash: '3e66e311be5a208bc09e51cd429263a041c49615c00c81462023006c568e26e2' });
export const RUNS = 3, CAP_MICROS = 2_000_000;

// The store as the batch runner takes a case: { id, key, world, rebuild }. The key holds only the clock and the names.
export function demoStore() {
  const spec = { seed: STORE.id, cause: STORE.cause, rows: loadDaily() }, world = buildCase(spec);
  requireThat(world.hash === STORE.hash, `merchant demo: the store is no longer the one that was agreed (${world.hash})`);
  return { id: STORE.id, key: { case_id: STORE.id, now: STORE.now, world_version: world.version.id }, world,
    rebuild: fix => buildCase({ ...spec, fix }) };
}

const SHOWABLE = { enable_webhook: 'repair_connection', mark_orders_paid: 'mark_orders_paid' };
const targets = effects => effects.filter(e => e.type === 'mark_orders_paid').flatMap(e => e.order_ids);

// The five checks, in the ticket's order: [{ check, ok, detail }]. A run is shown when all five hold.
export async function checkRun(path, { store, card, system }) {
  const recording = readRecording(path), { events } = recording, last = events.at(-1);
  const proposal = events.find(e => e.type === 'proposal'), effects = proposal?.arguments.effects ?? [];
  const priced = events.find(e => e.type === 'priced_proposal'), orders = targets(effects);
  const replay = await replayRecording(recording, { ...store, card, system }).catch(error => ({ status: 'mismatch', detail: error.message }));
  const evidence = evidenceOf(path, recording).status;
  // Code read each order and its payment again when it priced the proposal, and priced only those captured and not yet paid.
  const held = new Set(priced?.recoverable_orders), unpaid = orders.filter(id => !held.has(id));
  const other = effects.filter(e => !Object.hasOwn(SHOWABLE, e.type)).map(e => e.type);
  return [
    ['finished with a fix to propose', last.status === 'proposed' && effects.length > 0, proposal ? `${last.status}, ${effects.length} actions` : last.status],
    ['its log replays exactly', replay.status === 'reproduced', replay.detail ?? replay.status],
    ['its evidence can be shown', evidence === 'ready', evidence],
    ['marks paid only unpaid orders whose money Razorpay holds', Boolean(priced) && unpaid.length === 0, unpaid.length ? `not so for ${unpaid.join(', ')}` : `${orders.length} orders`],
    ['proposes only actions the demo can show', orders.length > 0 && other.length === 0, effects.map(e => e.type).join(', ') || 'none'],
  ].map(([check, ok, detail]) => ({ check, ok, detail }));
}

function evidenceOf(path, { bytes, events }) {
  return merchantEvidence({ path, run_id: events[0].run_id, head: verifyChain(bytes.toString('utf8')).head });
}

// The incident file a run would become, worked out from its log and its store, with the words still to be written. Its
// one step and finding stand only so that readIncident can say what else does not fit.
export function draftIncident(path, { store, card }) {
  const recording = readRecording(path), { events, bytes } = recording;
  const proposal = events.find(e => e.type === 'proposal').arguments, evidence = evidenceOf(path, recording);
  const totals = new Map(store.world.orders.map(o => [o.woo_id, o.total_paise]));
  const backed = (evidence.claims ?? []).find(c => ['recorded', 'calculated'].includes(c.label));
  return {
    format: FORMAT, id: 'paid-but-pending', title: 'TO WRITE',
    source: { investigation: { kind: 'recorded', model: card.model, recorded_on: events.find(e => e.type === 'send_attempt').started_at.slice(0, 10), log_sha256: sha256(bytes) },
      consequences: { kind: 'fictional' } },
    alert: JSON.parse(triggerRecord(store.world, store.key.now)),
    steps: [{ id: 'to-write', checked: 'TO WRITE', why: 'TO WRITE', learned: 'TO WRITE', claims: backed ? [backed.id] : [] }],
    findings: [{ id: 'to-write', text: 'TO WRITE', claim: backed?.id ?? null }],
    evidence,
    proposal: { actions: proposal.effects.map(e => SHOWABLE[e.type]), orders: targets(proposal.effects).map(id => ({ id, paise: totals.get(id) })) },
    branches: { approve: null, reject: null },
  };
}

// The first thing about a run that readIncident refuses, or null when it fits. Reported beside the checks and never one
// of them: a run the format cannot hold is a question for the owner, not a reason to show a later one.
export function misfit(path, at) {
  try { readIncident(draftIncident(path, at)); return null; } catch (error) { return error.message; }
}
