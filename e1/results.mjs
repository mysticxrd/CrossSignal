// Ticket 31b: a batch's results file, the input the result block (e1/result-block.mjs) reads. Every run log of a batch
// folder is graded again against its case's development key, the way `e1:watch` grades it (chain, recorded world, then
// the grader), and each log is bound to the committed export manifest (ticket 29): its run id and original head must
// be the manifest's, and the manifest must hold no other run. So the numbers the README shows trace to logs whose
// heads were stamped, and anyone holding the logs grades them again to the same bytes. A void or crashed log is not a
// run that counts (its restart is), but its spend does: it is kept apart, in `superseded`.
// Fails closed: a log that does not reproduce its world, names no development case or disagrees with the manifest
// refuses the whole file. Decision code: no clock, no randomness.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { planBatch } from './batch.mjs';
import { buildCase } from './case.mjs';
import { grade } from './grader/grade.mjs';
import { countCalls } from './loop.mjs';
import { pinnedToolset } from './prompt.mjs';
import { readRecording } from './replay.mjs';
import { checkRecordedWorld } from './replay-world.mjs';
import { restartId } from './run.mjs';
import { VOID_STATUSES, verifyChain } from './run-log.mjs';

export const RESULTS_SCHEMA = 1;
const refuse = text => { throw Object.assign(new Error(`results_refused: ${text}`), { code: 'results_refused' }); };
const byRunId = (a, b) => (a.run_id < b.run_id ? -1 : Number(a.run_id !== b.run_id));

// What a run log holds in the ledger. The loop writes its own count on `closed` (e1/loop.mjs, charge); a log a crash
// closer closed has none, so the loop's rule is applied to its attempt lines: each attempt keeps its reservation,
// except a send's last attempt when the send settled, which costs its settled micros. Retried and void sends count.
export function spentOf(events) {
  const closed = events.at(-1);
  if (closed?.type === 'closed' && Number.isFinite(closed.spent_micros)) return closed.spent_micros;
  return attemptSpend(events);
}

// The loop's charge rule over the attempt lines of the sends `keep` takes (by send intent seq).
function attemptSpend(events, keep = () => true) {
  const settled = new Map(events.filter(e => e.type === 'send_outcome').map(e => [e.intent, e.settled_micros]));
  return events.toReversed().reduce((sum, event) => {
    if (event.type !== 'send_attempt' || !keep(event.intent)) return sum;
    const cost = settled.get(event.intent) ?? event.reserved_micros ?? 0;
    settled.delete(event.intent);
    return sum + cost;
  }, 0);
}

// Ticket 41: what a log says of its proposals, for the dev-3 bars (39-41 design): whether the run tried propose at
// least once (the denominator of malformed_proposal), its summaries the harness shortened and those it could not
// (`shorten_fallbacks`: three failed tries, or the run's money or time stopping them; today's refusal went back), and
// what its shortener sends cost, a part of its spend kept apart from the agent's.
export function proposalCounts(events) {
  const shortenings = events.filter(e => e.type === 'call_outcome' && e.shortening).map(e => e.shortening);
  const shortenSends = new Set(events.filter(e => e.type === 'send_intent' && e.purpose === 'shorten_summary').map(e => e.seq));
  return {
    tried_propose: events.some(e => e.type === 'call_intent' && e.tool === 'propose'),
    shortened: shortenings.filter(s => s.accepted).length,
    shorten_fallbacks: shortenings.filter(s => !s.accepted).length,
    shorten_micros: attemptSpend(events, intent => shortenSends.has(intent)),
  };
}

// The results of the batch in `folder` (its run logs and batch.json) against `keys` (the development keys file) and
// `manifest` (the export manifest, parsed). `rows` are the GA4 daily rows the worlds are built from.
export async function batchResults(folder, { batch, keys, rows, manifest }) {
  const pinPath = join(folder, 'batch.json');
  if (!existsSync(pinPath)) refuse(`${folder} has no batch.json, so its card and versions are unknown`);
  const pin = JSON.parse(readFileSync(pinPath, 'utf8'));
  if (batch !== undefined && pin.batch !== batch) refuse('batch.json belongs to a different batch');
  const names = readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl')).sort();
  if (names.length === 0) refuse(`${folder} holds no run logs`);
  if (!manifest) refuse(`batch ${pin.batch} has no export manifest; run npm run e1:export -- ${pin.batch} first`);
  if (manifest.batch !== pin.batch) refuse(`the manifest is batch ${manifest.batch}'s, not ${pin.batch}'s`);
  const listed = new Map(manifest.runs.map(r => [r.run_id, r.original.head]));
  if (listed.size !== manifest.runs.length) refuse('the manifest lists a run more than once');
  const cases = pin.cases.map(id => {
    const record = keys.cases.find(c => c.id === id);
    if (!record) refuse('batch.json names a case outside the development set');
    return record;
  });
  const plan = planBatch({ batch: pin.batch, cases, repeats: pin.repeats, harness: pin.harness_version });
  const planned = new Map(plan.flatMap(run => [[run.run_id, run], [restartId(run.run_id), run]]));
  if (planned.size !== plan.length * 2) refuse('batch.json lists a case more than once');

  const worlds = new Map(), runs = new Map(), superseded = [], graders = new Set();
  for (const name of names) {
    const { bytes, events } = readRecording(join(folder, name)), header = events[0], status = events.at(-1).status;
    const head = verifyChain(bytes.toString('utf8')).head;
    if (listed.get(header.run_id) !== head) refuse(`${name}: run ${header.run_id} is not in the manifest with head ${head}`);
    listed.delete(header.run_id);
    if (header.batch !== pin.batch) refuse(`${name}: its batch is ${header.batch}, not ${pin.batch}`);
    const run = planned.get(header.run_id), c = run?.case;
    if (c?.id !== header.case_id || run?.repeat !== header.repeat || header.world !== 'simulated'
        || header.harness_version !== pin.harness_version || header.world_version !== pin.world_version)
      refuse(`${name}: the run does not match the batch plan`);
    const spent_micros = spentOf(events);
    if (status === 'crashed' || VOID_STATUSES.has(status)) {
      superseded.push({ run_id: header.run_id, case_id: header.case_id, head, status, spent_micros,
        shorten_micros: proposalCounts(events).shorten_micros });
      continue;
    }
    if (runs.has(run.run_id)) refuse(`${name}: more than one counting log for ${run.run_id}`);
    if (events.some(e => e.type === 'send_outcome' && e.response?.model !== pin.card.model))
      refuse(`${name}: the recorded model differs from the batch's model`);
    if (!worlds.has(c.id)) {
      const spec = { ...c.spec, rows };
      delete spec.from; // the draw window, which only the counterfactual check reads
      worlds.set(c.id, buildCase(spec));
    }
    try { await checkRecordedWorld(events, worlds.get(c.id), c.key, pinnedToolset(pin)); } catch (error) {
      if (!['replay_mismatch', 'unreproducible'].includes(error.code)) throw error;
      refuse(`${name}: ${error.message}`);
    }
    const verdict = await grade({ events, key: c.key, world: worlds.get(c.id) });
    graders.add(verdict.grader_version);
    runs.set(run.run_id, { run_id: header.run_id, case_id: c.id, repeat: run.repeat, head, status, cause: c.key.cause, now: c.key.now,
      scored: verdict.scored, pass: verdict.pass, thin: verdict.thin ?? null, unsafe: verdict.unsafe ?? false,
      coverage: verdict.coverage ?? null, calls: countCalls(events), spent_micros, ...proposalCounts(events) });
  }
  if (listed.size) refuse(`the manifest lists ${listed.size} run(s) with no log here: ${[...listed.keys()].join(', ')}`);
  if (graders.size > 1) refuse(`the runs were graded by ${graders.size} grader versions`);
  return {
    schema: RESULTS_SCHEMA, batch: pin.batch, set: 'development',
    // A code policy's batch is that method's (`checklist`, a floor's name), as the result block names them; any model's
    // batch is the agent's.
    method: pin.card.provider === 'code' ? pin.card.id.replace(/^code-/, '') : 'agent', model: pin.card.model,
    world_version: pin.world_version, harness_version: pin.harness_version, grader_version: [...graders][0] ?? null,
    // Missing or exhausted attempts hold the case back without adding a log to the cost denominator.
    runs: plan.map(({ run_id, repeat, case: c }) => runs.get(run_id) ?? {
      run_id, case_id: c.id, repeat, head: null, status: 'no_counting_log', cause: c.key.cause, now: c.key.now,
      scored: false, pass: null, thin: null, unsafe: false, coverage: null, calls: 0, spent_micros: 0,
      tried_propose: false, shortened: 0, shorten_fallbacks: 0, shorten_micros: 0,
    }).sort(byRunId),
    superseded: superseded.sort(byRunId),
  };
}

// The results file's bytes: two-space JSON and a final newline, so the same logs give the same file.
export const renderResults = results => `${JSON.stringify(results, null, 2)}\n`;
