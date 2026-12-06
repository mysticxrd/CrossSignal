// Ticket 20a (Fix F5): a batch runner that never runs a run twice. One batch runner runs at a time, under a lock the
// operating system holds for it; each run's id is fixed by (batch, case, repeat, harness version), so a second start
// finds the runs the first one closed and skips them. A batch is pinned to the harness and world it started under.
// Unclosed runs and a void or crashed first attempt with no restart are refused here, never guessed at: ticket 20b
// closes them crashed and restarts them under ticket 16's rule.
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { canonicalJson } from './canonical.mjs';
import { openCaseClock } from './clock.mjs';
import { NO_CONTROLS } from './controls.mjs';
import { finishProposed } from './finish.mjs';
import { LOOP_CAPS, LOOP_SETTINGS } from './loop.mjs';
import { Admission, restartId, runCase } from './run.mjs';
import { VOID_STATUSES, sha256, verifyChain } from './run-log.mjs';
import { openSimulator } from './simulator.mjs';
import { ist } from './tools/core.mjs';
import { TOOLSET, TOOLSET_HASH } from './tools/index.mjs';

const NAME = /^[\w-]+$/;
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

// The harness version (GLOSSARY): the prompt, the toolset and its sources, and the loop's settings, every one of
// them (LOOP_SETTINGS: caps, the notes the model reads, the tools that must be alone), with the caps a batch runs
// under in place of the defaults; with the default caps the loop part is LOOP_HASH. The policy version sits outside
// it (it shapes approval and execution, never the run), and so does the model, which the batch pins beside it. The
// grader is not in it either: regrading a batch never reruns it. `settings` is replaced only by tests.
export const harnessVersion = ({ system, caps = LOOP_CAPS, settings = LOOP_SETTINGS }) => sha256(canonicalJson({
  prompt: sha256(system), toolset: TOOLSET_HASH, loop: sha256(canonicalJson({ ...settings, caps })) }));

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
// world version, price card, case list or repeat count is refused, so one batch never mixes two. A pin that cannot
// be read refuses too. It is written whole in a private file and hard-linked into place, so a kill mid-write never
// leaves a torn pin that would refuse every later start.
function pin(folder, want) {
  const path = join(folder, 'batch.json'), own = `${path}.${process.pid}`;
  writeFileSync(own, `${canonicalJson(want)}\n`);
  try { linkSync(own, path); return; } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  } finally {
    unlinkSync(own);
  }
  let have = null;
  try { have = JSON.parse(readFileSync(path, 'utf8')); } catch { /* refused below */ }
  if (canonicalJson(have) !== canonicalJson(want)) throw refuse('batch_pin_changed', `${path} holds ${JSON.stringify(have)}, this start is ${JSON.stringify(want)}`);
}

// A first attempt that ended void or crashed is restarted once (ticket 16; decision `restart`); a restart that ends
// so too leaves its case not scored.
const restarts = status => VOID_STATUSES.has(status) || status === 'crashed';

// Where a planned run stands, from its logs and the ledger: `new` (no log, no claim), `done` (closed for good, with
// its status, `not_scored` when its restart also ended void or crashed, as a first start reports it) or `unfinished`
// (anything 20b must settle: an unclosed, empty or broken log, a first attempt to restart, or a run id the ledger
// holds with no log, its writer killed between the claim and the header).
function standing(folder, runId, claimed) {
  const read = id => {
    const path = join(folder, `${id}.jsonl`);
    if (!existsSync(path)) return null;
    const chain = verifyChain(readFileSync(path, 'utf8'));
    return chain.ok && chain.events.length > 0 ? chain.events.at(-1) : { type: 'unreadable' };
  };
  const first = read(runId), second = read(restartId(runId)), unfinished = { state: 'unfinished' };
  if (second) return second.type === 'closed' ? { state: 'done', status: restarts(second.status) ? 'not_scored' : second.status } : unfinished;
  if (first) return first.type === 'closed' && !restarts(first.status) ? { state: 'done', status: first.status } : unfinished;
  return claimed(runId) ? unfinished : { state: 'new' };
}

// Runs a batch: `cases` are { id, world, key, rebuild } (a development case, built), each run `repeats` times. A run's
// turns come from `fetchFor({ caseId, repeat, runId, attempt })`, the provider's fetch for that attempt, at `apiKey`.
// Logs and simulator journals go to `dir/<batch>/`. `budget` is the ledger every send reserves in, and `runMicros`
// admission's run cap. Every run is checked before any starts; a run already closed is skipped. A proposed run is
// closed through finishProposed with no stop or switch (ticket 20c reads them from files). A run that throws stops
// the batch, its log left as the throw left it (open, or closed crashed by finishProposed): the next start refuses
// with `batch_unfinished` until ticket 20b settles it, never skipping it or running past it. `onLocked` is for tests.
// Returns each planned run's id, case, repeat, whether this start ran it, and its status (its case's outcome when the
// case was not admitted or not scored).
export async function runBatch({ batch, cases, repeats, card, system, fetchFor, apiKey, budget, runMicros = LOOP_CAPS.run_micros,
  dir, lockPath, caps = LOOP_CAPS, onLocked = async () => {} }) {
  const release = takeBatchLock(lockPath);
  try {
    await onLocked();
    const harness = harnessVersion({ system, caps });
    const worldVersions = [...new Set(cases.map(c => c.key.world_version))];
    requireThat(worldVersions.length === 1, `batch: one world version per batch, not ${worldVersions.join(', ')}`);
    const plan = planBatch({ batch, cases, repeats, harness });
    const folder = join(dir, batch);
    mkdirSync(folder, { recursive: true });
    pin(folder, { batch, harness_version: harness, world_version: worldVersions[0], card, cases: cases.map(c => c.id), repeats });
    const stands = plan.map(run => ({ ...run, ...standing(folder, run.run_id, id => budget.claimed(id)) }));
    const unfinished = stands.filter(r => r.state === 'unfinished').map(r => r.run_id);
    if (unfinished.length) throw refuse('batch_unfinished', `${unfinished.join(', ')} must be settled before the batch goes on (ticket 20b)`);

    const admission = new Admission(budget, { runMicros, provider: card.provider }), done = [];
    for (const run of stands) {
      if (run.state === 'done') { done.push({ run_id: run.run_id, case_id: run.case.id, repeat: run.repeat, ran: false, status: run.status }); continue; }
      done.push({ run_id: run.run_id, case_id: run.case.id, repeat: run.repeat, ran: true, status: await runOne({ run, folder, harness, batch, card, system, fetchFor, apiKey, admission, caps }) });
    }
    return done;
  } finally {
    release();
  }
}

// One planned run: runCase (admission, header, loop, one restart of a void), then a proposed run closed. Returns the
// status of its last attempt, or its case's outcome when no attempt counts.
async function runOne({ run, folder, harness, batch, card, system, fetchFor, apiKey, admission, caps }) {
  const { world, key, rebuild } = run.case, sims = [];
  let sim = null;
  const open = attempt => {
    const clock = openCaseClock({ world, now: key.now });
    const id = attempt === 1 ? run.run_id : restartId(run.run_id);
    sim = openSimulator({ world, journal: join(folder, `${id}.sim.jsonl`), clock: clock.now, rebuild });
    sims.push(sim);
    return { toolset: TOOLSET, clock, backend: sim.backend, stateHash: sim.stateHash, system,
      trigger: { alert: 'store_revenue_dip', now: ist(key.now) }, fetchImpl: fetchFor({ caseId: run.case.id, repeat: run.repeat, runId: id, attempt }) };
  };
  const header = { world: 'simulated', world_version: key.world_version, case_id: key.case_id, batch, repeat: run.repeat, harness_version: harness };
  try {
    const out = await runCase({ admission, dir: folder, runId: run.run_id, header, open, card, key: apiKey, caps });
    if (out.log) {
      const fields = { calls: out.result.calls, turns: out.result.turns, spent_micros: out.result.spent_micros };
      await finishProposed({ out, sim, world, key, controls: NO_CONTROLS, fields });
    }
    if (out.outcome !== 'scored') return out.outcome;
    return verifyChain(readFileSync(out.runs.at(-1).path, 'utf8')).events.at(-1).status;
  } finally {
    for (const s of sims) s.close();
  }
}
