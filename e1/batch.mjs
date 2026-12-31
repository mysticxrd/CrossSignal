// Tickets 20a and 20b (Fix F5): a batch runner that never runs a run twice. One batch runner runs at a time, under a
// lock the operating system holds for it; each run's id is fixed by (batch, case, repeat, harness version), so a second
// start finds the runs the first one closed and skips them. A batch is pinned to the harness and world it started
// under. A rerun after a kill closes what the kill left open `crashed` and restarts it under ticket 16's rule. Ticket
// 20c: runs go at most the preregistered concurrency limit at a time, and each run's execution reads its stop and the
// operator's switch from files in the batch's controls folder.
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { canonicalJson } from './canonical.mjs';
import { openCaseClock } from './clock.mjs';
import { fileControls } from './controls.mjs';
import { finishProposed } from './finish.mjs';
import { LOOP_CAPS, LOOP_SETTINGS } from './loop.mjs';
import { Admission, restartId, runCase } from './run.mjs';
import { VOID_STATUSES, ZERO, closeCrashed, sha256, verifyChain } from './run-log.mjs';
import { toolsetOf } from './prompt.mjs';
import { EFFORTS } from './request.mjs';
import { openSimulator } from './simulator.mjs';
import { ist } from './tools/core.mjs';

export const NAME = /^[\w-]+$/;
// The preregistered limit on runs in flight (section 9, e1/preregistration.json `batch`).
export const CONCURRENCY_LIMIT = JSON.parse(readFileSync(new URL('./preregistration.json', import.meta.url), 'utf8')).batch.concurrency_limit;
const refuse = (code, text) => Object.assign(new Error(`${code}: ${text}`), { code });

// The batch lock (decision `os-lock`): an exclusive SQLite transaction held open for the batch's life. The operating
// system frees it when the process ends, killed or not, so a lock is never left stale and a rerun after a kill takes it
// at once. A second runner is refused at once (`batch_locked`), and any other failure to take it (a missing folder, a
// path that is a directory) is `batch_lock_unavailable`: a lock that cannot be taken means nothing runs. One lock
// covers every batch (decision `global-lock`), so admission's count of runs in flight (e1/run.mjs) is the whole
// machine's. Returns the release.
export function takeBatchLock(path) {
  let db = null;
  try {
    db = new DatabaseSync(path);
    db.exec('PRAGMA busy_timeout=0; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE');
  } catch (error) {
    try { db?.close(); } catch { /* the open itself failed */ }
    throw Object.assign(refuse(error.errcode === 5 ? 'batch_locked' : 'batch_lock_unavailable', `${path}: ${error.message}`), { cause: error });
  }
  // Closing the connection ends the transaction and frees the lock even if the rollback fails, and a failed rollback
  // must not hide the error the batch is already throwing.
  return () => {
    try { db.exec('ROLLBACK'); } catch { /* closing below ends the transaction */ } finally { db.close(); }
  };
}

// The harness version (GLOSSARY): the prompt, the toolset it runs with (e1/prompt.mjs toolsetOf) and its sources,
// and the loop's settings, every one of them (LOOP_SETTINGS: caps, the notes the model reads, the tools that must be alone), with the caps a batch runs
// under in place of the defaults; with the default caps the loop part is LOOP_HASH. The policy version sits outside
// it (it shapes approval and execution, never the run), and so does the model, which the batch pins beside it. The
// grader is not in it either: regrading a batch never reruns it. `settings` is replaced only by tests.
export const harnessVersion = ({ system, caps = LOOP_CAPS, settings = LOOP_SETTINGS }) => sha256(canonicalJson({
  prompt: sha256(system), toolset: toolsetOf(system).hash, loop: sha256(canonicalJson({ ...settings, caps })) }));

// What batch.json holds (`pin`); the batch command's estimate builds the same to tell whether a start would be refused.
export const batchPin = ({ batch, harness, system, worldVersion, card, effort = 'low', caps = LOOP_CAPS, cases, repeats }) => ({ batch, harness_version: harness,
  prompt_version: sha256(system), world_version: worldVersion, card, effort, output_limit: caps.output_tokens, cases: cases.map(c => c.id), repeats });

// A pin from before ticket 45C2 names no prompt version; its harness version already covers the prompt, so it still
// matches a start that differs only by naming one. A pin that names no effort ran at low, so it matches only a low start.
// The output limit is in the harness version too; it is named so a replay can find it once that version has moved on.
export function samePin(have, want) {
  const older = { ...want };
  if (have && typeof have === 'object' && !Object.hasOwn(have, 'prompt_version')) delete older.prompt_version;
  if (have && typeof have === 'object' && !Object.hasOwn(have, 'effort') && older.effort === 'low') delete older.effort;
  if (have && typeof have === 'object' && !Object.hasOwn(have, 'output_limit') && older.output_limit === LOOP_CAPS.output_tokens) delete older.output_limit;
  return canonicalJson(have) === canonicalJson(older);
}

// A run's fixed id: readable in front, the hash of everything that makes it this run behind.
export const batchRunId = ({ batch, caseId, repeat, harness }) => `${caseId}-r${repeat}-${sha256(`${batch}|${caseId}|${repeat}|${harness}`).slice(0, 12)}`;

// Every run the batch holds, in order: each case, repeats 1..n.
export function planBatch({ batch, cases, repeats, harness }) {
  requireThat(NAME.test(batch), `batch: bad batch name ${batch}`);
  requireThat(Number.isInteger(repeats) && repeats >= 1, `batch: repeats must be a positive integer, not ${repeats}`);
  return cases.flatMap(c => {
    requireThat(NAME.test(c.id), `batch: bad case id ${c.id}`);
    requireThat(c.key?.case_id === c.id, `batch: case ${c.id} carries the key of ${c.key?.case_id}`);
    return Array.from({ length: repeats }, (_, i) => ({ case: c, repeat: i + 1, run_id: batchRunId({ batch, caseId: c.id, repeat: i + 1, harness }) }));
  });
}

// The pin (decision `pin-harness`): the first start writes batch.json; a later one under another harness version,
// world version, price card, effort, case list or repeat count is refused, so one batch never mixes two. Ticket 45C2: it
// names the prompt version too, so a replay finds the prompt and the toolset the batch ran under even once the
// harness version no longer matches any (scripts/e1-replay.mjs). A pin that cannot
// be read refuses too. It is written whole in a private file and hard-linked into place, so a kill mid-write never
// leaves a torn pin that would refuse every later start.
function pin(folder, want) {
  const path = join(folder, 'batch.json'), own = `${path}.${process.pid}`;
  writeFileSync(own, `${canonicalJson(want)}\n`);
  try { linkSync(own, path); return want; } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    unlinkSync(own);
  }
  let have = null;
  try { have = JSON.parse(readFileSync(path, 'utf8')); } catch { /* refused below */ }
  if (!samePin(have, want)) throw refuse('batch_pin_changed', `${path} holds ${JSON.stringify(have)}, this start is ${JSON.stringify(want)}`);
  return have;
}

// A first attempt that ended void or crashed is restarted once (ticket 16; decision `restart`); a restart that ends
// so too leaves its case not scored.
const restarts = status => VOID_STATUSES.has(status) || status === 'crashed';

// A log as a rerun finds it: null when there is no file; else its whole lines and their head (a torn last line is
// left to the crash closer, which cuts it), or `broken` when the chain breaks before its last line, or bytes follow
// a `closed` line: a closed log is never written again, so a tail after it is damage, not a torn write.
export function readLog(folder, id) {
  const path = join(folder, `${id}.jsonl`);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8'), end = text.lastIndexOf('\n') + 1, chain = verifyChain(text.slice(0, end));
  if (!chain.ok) return { path, broken: chain.error };
  if (end < text.length && chain.events.at(-1)?.type === 'closed') return { path, broken: { seq: chain.events.length, reason: 'bytes after closed' } };
  return { path, events: chain.events, head: chain.head };
}
const unclosed = log => log.events.length > 0 && log.events.at(-1).type !== 'closed';

// Where a planned run stands, from its logs and the ledger (decision `restart`; ticket 16's rule, one restart):
// - `broken`: a chain that breaks before its last line; a person must look, so the batch refuses.
// - `open`: a log a killed writer left unclosed, which the runner closes `crashed` (closeCrashed) before anything runs.
// - `done`: closed for good, with its status, `not_scored` when the restart also ended void or crashed or was
//   claimed and never got a whole header; a restart is never run again.
// - `restart`: a first attempt to restart as `<id>-a2` with `restart_of: { run_id, head }`: it closed void or crashed,
//   or it never got a whole header (a log with no whole line, or a claim with no log: nothing was sent, head zeros).
// - `new`: no log and no claim.
function standing(folder, runId, claimed) {
  const first = readLog(folder, runId), second = readLog(folder, restartId(runId));
  for (const log of [first, second]) if (log?.broken) return { state: 'broken', path: log.path, reason: `seq ${log.broken.seq}: ${log.broken.reason}` };
  for (const log of [second, first]) if (log && unclosed(log)) return { state: 'open', path: log.path };
  if (second || claimed(restartId(runId))) {
    const status = second?.events.at(-1)?.status;
    return { state: 'done', status: status === undefined || restarts(status) ? 'not_scored' : status };
  }
  if (first?.events.length > 0) {
    const { status } = first.events.at(-1);
    return restarts(status) ? { state: 'restart', restart: { run_id: runId, head: first.head } } : { state: 'done', status };
  }
  return first || claimed(runId) ? { state: 'restart', restart: { run_id: runId, head: ZERO } } : { state: 'new' };
}

// Where each planned run stands, read from the logs in `dir/<batch>/` and the ledger's claims, without the lock and
// without writing: what `--estimate` counts before a paid start (ticket 33b).
export function surveyBatch({ batch, cases, repeats, system, caps = LOOP_CAPS, dir, budget }) {
  const plan = planBatch({ batch, cases, repeats, harness: harnessVersion({ system, caps }) });
  return plan.map(run => ({ run_id: run.run_id, case_id: run.case.id, repeat: run.repeat,
    ...standing(join(dir, batch), run.run_id, id => budget.claimed(id)) }));
}

// Runs a batch: `cases` are { id, world, key, rebuild } (a development case, built), each run `repeats` times. A run's
// turns come from `fetchFor({ caseId, repeat, runId, attempt })`, the provider's fetch for that attempt, at `apiKey`.
// Logs and simulator journals go to `dir/<batch>/`. `budget` is the ledger every send reserves in, and `runMicros`
// admission's run cap. Every run is settled before any starts: a broken log refuses the batch (`batch_broken_log`)
// with nothing touched; an unclosed one is closed `crashed` (the batch lock keeps a second closer away, so a dead
// writer's lock is taken; a live one's is refused); a closed run is skipped; a void or crashed first attempt restarts
// once. A crashed run is never resumed, so `resume()` is never called from a batch. Up to `concurrency` runs (at most
// the preregistered limit) are in flight at once. A proposed run is closed through finishProposed under file controls
// (decision `file-controls`): the switch is `dir/<batch>/controls/switch`, a run's stop `stop-<run id>` there, read
// with the run log's own header, so a restart honours a stop under its own id or the id it restarts. The runner
// creates the folder at start, so a folder missing later reads as unreadable and halts; a start that finds the switch
// on refuses (`batch_switch_on`). A run that throws stops the
// batch: no further run starts, the runs in flight finish (the lock is never freed under a live writer; decision
// `drain`), and the first error is thrown; the next start settles what it left. `onLocked` and `onJournaled` (handed
// to every simulator) are for tests; `onFinished(runs)` runs once every run is closed, still under the lock (the batch
// command's closing check). `capMicros` (decision `batch-cap`) caps what this batch's runs, restarts
// included, may hold in the ledger, in admission; null leaves the ceiling the only limit.
// Returns each planned run's id, case, repeat, whether this start ran it, and its status (its case's outcome when the
// case was not admitted or not scored).
export async function runBatch({ batch, cases, repeats, card, effort = 'low', system, fetchFor, apiKey, budget, runMicros = LOOP_CAPS.run_micros,
  dir, lockPath, caps = LOOP_CAPS, concurrency = CONCURRENCY_LIMIT, capMicros = null, onLocked = async () => {}, onFinished = async () => {},
  onJournaled }) {
  requireThat(Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= CONCURRENCY_LIMIT,
    `batch: concurrency must be 1..${CONCURRENCY_LIMIT}, not ${concurrency}`);
  requireThat(EFFORTS.includes(effort), `batch: effort is ${EFFORTS.join(' or ')}, not ${effort}`);
  const release = takeBatchLock(lockPath);
  try {
    await onLocked();
    const harness = harnessVersion({ system, caps });
    const worldVersions = [...new Set(cases.map(c => c.key.world_version))];
    requireThat(worldVersions.length === 1, `batch: one world version per batch, not ${worldVersions.join(', ')}`);
    const plan = planBatch({ batch, cases, repeats, harness });
    const folder = join(dir, batch);
    mkdirSync(folder, { recursive: true });
    const planPin = pin(folder, batchPin({ batch, harness, system, worldVersion: worldVersions[0], card, effort, caps, cases, repeats }));
    const batchHash = sha256(canonicalJson(planPin));
    const controlsDir = join(folder, 'controls');
    mkdirSync(controlsDir, { recursive: true });
    // A switch left on from an earlier pause would turn every yes of this start into a no, and close its runs for
    // good: a start under the switch runs nothing.
    if (existsSync(join(controlsDir, 'switch'))) throw refuse('batch_switch_on', `${join(controlsDir, 'switch')} exists: remove it to run the batch`);
    const survey = () => plan.map(run => ({ ...run, ...standing(folder, run.run_id, id => budget.claimed(id)) }));
    let stands = survey();
    const broken = stands.filter(r => r.state === 'broken');
    if (broken.length) throw refuse('batch_broken_log', broken.map(r => `${r.path} (${r.reason})`).join(', '));
    // Closing changes what a log says (a stamp already on disk keeps its own status), so every run is read again after.
    // A dead writer's log is closed even if a later one refuses (`run_locked`, a live writer's): closing it is what
    // any later start would do, and it records nothing the kill did not already decide. A run still unsettled after
    // the second read (both attempts left open, which no writer here produces) refuses rather than start attempt 1.
    const open = stands.filter(r => r.state === 'open');
    for (const r of open) closeCrashed(r.path);
    if (open.length) stands = survey();
    const unsettled = stands.filter(r => r.state === 'open' || r.state === 'broken').map(r => r.run_id);
    if (unsettled.length) throw refuse('batch_unsettled', `${unsettled.join(', ')} still open after closing`);

    const admission = new Admission(budget, { runMicros, provider: card.provider, capMicros,
      capRuns: plan.flatMap(run => [run.run_id, restartId(run.run_id)]) });
    const report = (run, ran, status) => ({ run_id: run.run_id, case_id: run.case.id, repeat: run.repeat, ran, status });
    const done = stands.map(run => (run.state === 'done' ? report(run, false, run.status) : null));
    const todo = stands.flatMap((run, i) => (run.state === 'done' ? [] : [i]));
    let next = 0, failure = null;
    const worker = async () => {
      while (failure === null && next < todo.length) {
        const i = todo[next++];
        try {
          done[i] = report(stands[i], true, await runOne({ run: stands[i], folder, controlsDir, harness, batch, batchHash,
            card, effort, system, fetchFor, apiKey, admission, caps, onJournaled }));
        } catch (error) { failure ??= { error }; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
    if (failure) throw failure.error;
    // Still under the lock, so no other start writes a log or a ledger row while the caller's closing check reads them.
    await onFinished(done);
    return done;
  } finally {
    release();
  }
}

// One planned run: runCase (admission, header, loop, one restart of a void, or the restart alone when `run.restart`
// names the first attempt), then a proposed run closed. Returns the status of its last attempt, or its case's outcome
// when no attempt counts.
async function runOne({ run, folder, controlsDir, harness, batch, batchHash, card, effort, system, fetchFor, apiKey, admission, caps, onJournaled }) {
  const { world, key, rebuild } = run.case, sims = [];
  let sim = null, clock = null;
  const open = attempt => {
    clock = openCaseClock({ world, now: key.now });
    const id = attempt === 1 ? run.run_id : restartId(run.run_id);
    sim = openSimulator({ world, journal: join(folder, `${id}.sim.jsonl`), clock: clock.now, rebuild, onJournaled });
    sims.push(sim);
    return { toolset: toolsetOf(system).toolset, clock, backend: sim.backend, stateHash: sim.stateHash, system,
      trigger: { alert: 'store_revenue_dip', now: ist(key.now) }, fetchImpl: fetchFor({ caseId: run.case.id, repeat: run.repeat, runId: id, attempt }) };
  };
  const header = { world: 'simulated', world_version: key.world_version, case_id: key.case_id, batch, repeat: run.repeat,
    harness_version: harness, batch_sha256: batchHash };
  try {
    const out = await runCase({ admission, dir: folder, runId: run.run_id, header, open, restart: run.restart ?? null, card, effort, key: apiKey, caps });
    if (out.log) {
      const fields = { calls: out.result.calls, turns: out.result.turns, spent_micros: out.result.spent_micros };
      await finishProposed({ out, sim, clock, world, key, controlsFor: logged => fileControls(controlsDir, logged), fields });
    }
    if (out.outcome !== 'scored') return out.outcome;
    return verifyChain(readFileSync(out.runs.at(-1).path, 'utf8')).events.at(-1).status;
  } finally {
    for (const s of sims) s.close();
  }
}
