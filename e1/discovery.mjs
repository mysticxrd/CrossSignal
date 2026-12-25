// Independent reading starts with the batch plan. The graded reader deliberately sorts failures first.
// Keep the index of original logs local. Only the queue, with opaque IDs, goes to the reader.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { batchRunId, NAME } from './batch.mjs';
import { canonicalJson } from './canonical.mjs';
import { DEVELOPMENT } from './development.mjs';
import { restartId } from './run.mjs';
import { cardinality, sha256, verifyChain, VOID_STATUSES, ZERO } from './run-log.mjs';

function plannedRuns(folder, batch) {
  let pin;
  try { pin = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8')); }
  catch { throw new Error('discovery: missing or unreadable batch.json'); }
  if (!pin || pin.batch !== batch || !NAME.test(batch)) throw new Error('discovery: wrong batch');
  const { cases, repeats, harness_version: harness } = pin;
  if (!Array.isArray(cases) || !cases.length || new Set(cases).size !== cases.length
      || !cases.every(id => DEVELOPMENT.some(c => c.id === id))
      || !Number.isSafeInteger(repeats) || repeats < 1 || typeof harness !== 'string' || !/^[a-f0-9]{64}$/.test(harness)
      || typeof pin.world_version !== 'string' || !pin.world_version || typeof pin.card?.model !== 'string' || !pin.card.model)
    throw new Error('discovery: invalid development batch plan');

  const slots = [], byId = new Map();
  for (const caseId of cases) for (let repeat = 1; repeat <= repeats; repeat++) {
    const id = batchRunId({ batch, caseId, repeat, harness });
    const slot = { id, caseId, repeat, attempts: new Map() };
    slots.push(slot);
    byId.set(id, slot);
    byId.set(restartId(id), slot);
  }
  return { pin, slots, byId };
}

// A damaged file can still be assigned to its planned slot by the runner's filename.
// Fixture and archived files can have other names. Never trust a header over a conflicting filename.
function judgeAttempt(text, path, pin, plan, byId, named) {
  const chain = verifyChain(text);
  const header = chain.ok && chain.events[0];
  const id = named ?? header?.run_id, slot = byId.get(id);
  if (!slot) return null;
  const broken = { id, broken: true };
  // The runner can leave a partial first line when killed before writing a whole header.
  if (id === slot.id && !text.includes('\n')) return { id, noHeader: true };
  if (!header || header.run_id !== id || header.batch !== pin.batch || header.case_id !== slot.caseId
      || header.repeat !== slot.repeat || header.world !== 'simulated' || header.masked
      || header.world_version !== pin.world_version || header.harness_version !== pin.harness_version
      || (Object.hasOwn(header, 'batch_sha256') && header.batch_sha256 !== plan)
      || header.attempt !== (id === slot.id ? 1 : 2) || cardinality(chain.events).length) return broken;
  const { events, head } = chain, status = events.at(-1).status;
  const voided = VOID_STATUSES.has(status) || status === 'crashed';
  if (!voided && events.some(e => e.type === 'send_outcome' && e.response?.model !== pin.card.model))
    return broken;
  const priced = events.some(e => e.type === 'priced_proposal');
  return { id, record: { run_id: id, head, path, restart: header.restart_of, voided, priced } };
}

// The review server asks again on every request. The same bytes under the same plan and name always get the same answer,
// so only those are judged once. Every call still reads and hashes every byte, and a read that fails is never kept.
// Holds the logs of the latest call alone: path -> { key, answer }.
let judged = new Map();

function readAttempt(path, pin, plan, byId, named, seen) {
  const bytes = readFileSync(path), key = `${plan}|${named}|${sha256(bytes)}`, prior = judged.get(path);
  const kept = prior?.key === key ? prior : { key, answer: judgeAttempt(bytes.toString('utf8'), path, pin, plan, byId, named) };
  seen.set(path, kept);
  return structuredClone(kept.answer); // A caller's edit must never reach the next request.
}

function collect(folder, pin, byId) {
  const plan = sha256(canonicalJson(pin)), seen = new Map();
  let unassigned = 0, duplicates = 0;
  for (const name of readdirSync(folder).sort()) {
    if (!name.endsWith('.jsonl') || name.endsWith('.sim.jsonl')) continue;
    const stem = name.slice(0, -6), named = byId.has(stem) ? stem : null;
    let item;
    try { item = readAttempt(join(folder, name), pin, plan, byId, named, seen); }
    catch { item = named && { id: named, broken: true }; }
    if (!item) { unassigned++; continue; }
    const slot = byId.get(item.id), { record } = item;
    if (item.noHeader) { slot.noHeader = true; continue; }
    if (item.broken) { slot.broken = true; continue; }
    const prior = slot.attempts.get(record.run_id);
    if (!prior) slot.attempts.set(record.run_id, record);
    else if (prior.head === record.head) duplicates++;
    else slot.broken = true;
  }
  judged = seen;
  return { unassigned, duplicates };
}

function disposition(slot) {
  const first = slot.attempts.get(slot.id), second = slot.attempts.get(restartId(slot.id));
  if (slot.broken || (first && first.restart !== null) || (slot.noHeader && (first || !second))) return 'unreadable';
  if (second) {
    // A crash before even the header was written can restart from the zero head.
    if ((first && !first.voided) || second.restart?.run_id !== slot.id
        || second.restart.head !== (first?.head ?? ZERO)) return 'unreadable';
    if (second.voided) return 'exhausted';
  } else if (!first || first.voided) return 'incomplete';
  return (second ?? first).priced ? 'proposals' : 'no_proposal';
}

// Shuffle by planned identity alone. Give each represented case one turn per round.
function interleave(slots) {
  const groups = new Map();
  for (const slot of slots) {
    if (!groups.has(slot.caseId)) groups.set(slot.caseId, []);
    groups.get(slot.caseId).push(slot);
  }
  const rounds = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.key.localeCompare(b.key));
    group.forEach((s, i) => (rounds[i] ??= []).push(s));
  }
  const order = [];
  for (const round of rounds) {
    round.sort((a, b) => a.key.localeCompare(b.key));
    if (round.length > 1 && round[0].caseId === order.at(-1)?.caseId) round.push(round.shift());
    order.push(...round);
  }
  return order.map(s => s.key);
}

export function discoveryQueue(folder, batch) {
  const { pin, slots, byId } = plannedRuns(folder, batch);
  const { unassigned, duplicates } = collect(folder, pin, byId);
  const groups = { proposals: [], no_proposal: [], exhausted: [], incomplete: [], unreadable: [] };
  const sources = new Map(), previous = new Map(), caseByRun = new Map();
  for (const slot of slots) {
    slot.key = sha256(`discovery-v1|${slot.id}`).slice(0, 24);
    const kind = disposition(slot);
    groups[kind].push(slot);
    if (kind === 'unreadable' || kind === 'incomplete') continue;
    const source = slot.attempts.get(restartId(slot.id)) ?? slot.attempts.get(slot.id);
    if (source.restart && slot.attempts.has(slot.id)) previous.set(slot.key, slot.attempts.get(slot.id));
    sources.set(slot.key, { path: source.path, run_id: source.run_id, head: source.head });
    caseByRun.set(source.run_id, slot.caseId);
  }
  const queue = { planned: slots.length, cases_with_proposals: new Set(groups.proposals.map(s => s.caseId)).size,
    unassigned_files: unassigned, duplicate_files: duplicates,
    ...Object.fromEntries(Object.entries(groups).map(([kind, rows]) => [kind, interleave(rows)])) };
  return { queue, sources, previous, pin, caseByRun };
}

// The terminal head commits to the restart link. Include the verified predecessor
// explicitly too, so the same plan slot always represents one investigation.
export function reviewCohort({ queue: q, sources, previous, pin }) {
  if (q.incomplete.length || q.unreadable.length || q.unassigned_files || q.duplicate_files
      || sources.size !== q.planned) throw Error('Incomplete, ambiguous or damaged review cohort');
  if (pin.batch === 'dev-2' && (pin.cases.length !== 16 || pin.repeats !== 3
      || q.proposals.length !== 33 || q.no_proposal.length !== 9 || q.exhausted.length !== 6))
    throw Error('Unexpected dev-2 plan or investigation counts');

  const identity = ({ run_id, head }) => ({ run_id, head });
  const runs = ['proposals', 'no_proposal', 'exhausted'].flatMap(status => q[status].map(key => ({
    ...identity(sources.get(key)), status, previous: previous.has(key) ? identity(previous.get(key)) : null,
  })));
  if (new Set(runs.map(r => r.run_id)).size !== q.planned) throw Error('Duplicate review identity');
  runs.sort((a, b) => a.run_id < b.run_id ? -1 : 1);
  const plan = sha256(canonicalJson(pin));
  const digest = sha256(canonicalJson({ version: 1, plan, runs }));
  return { plan, runs, digest };
}
