// Ticket 16: a run opens only when admitted, and a void run restarts once. Admission is section 9 decision 7 (spec
// step 2): a run starts only if the ceiling leaves at least (runs in flight + 1) x the $0.50 run cap, and each send
// still reserves for itself. A void run (section 4 decision 7; ADR 0002 addendum) restarts once from scratch on the
// same case as a new run whose header holds `restart_of: {run_id, head}` (section 7 decision 2); a second void makes
// the case "not scored". Each log keeps its own status, so "not scored" is the case's outcome, never a run's.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOOP_CAPS, runLoop } from './loop.mjs';
import { check } from './price-card.mjs';
import { VOID_STATUSES, createRunLog, verifyChain } from './run-log.mjs';

// Runs in flight are this process's runs between admission and the end of their loop: one batch runner admits every
// run (F5's batch lock refuses a second). A proposed run makes no more model sends, so it leaves the count then.
// `capMicros` (ticket 33b, decision `batch-cap`) is a second, smaller limit on the runs `capRuns` lists (a batch's
// planned ids and their restarts): their spend in the ledger, settled or still reserved, plus the same need must fit
// it. As with the ceiling, a run in flight counts by what it already holds and again in the need, so both fail closed.
// Null leaves the lifetime ceiling the only limit.
export class Admission {
  constructor(budget, { runMicros = LOOP_CAPS.run_micros, provider = 'nebius', capMicros = null, capRuns = [] } = {}) {
    Object.assign(this, { budget, runMicros, provider, capMicros, capRuns, inFlight: 0 });
  }

  // Claims the run id in the shared ledger, checked in the claim's own transaction, so no other process reserves
  // between the check and the claim. Throws `admission_refused` with nothing claimed; otherwise returns the release.
  admit(runId) {
    const need = (this.inFlight + 1) * this.runMicros;
    this.budget.claim(runId, this.provider, () => {
      check(this.budget.ceilingMicros - this.budget.usedMicros() >= need, 'admission_refused');
      if (this.capMicros !== null) check(this.capMicros - this.budget.usedMicrosBy(this.capRuns) >= need, 'admission_refused');
    });
    this.inFlight += 1;
    let open = true;
    return () => { if (open) { open = false; this.inFlight -= 1; } };
  }
}

// The restart's run id: the ledger refuses a second claim of the first one.
export const restartId = runId => `${runId}-a2`;

// Runs one case: admission, then the header, then the loop; a void run restarts once. `open(attempt)` builds the
// attempt's world and returns its loop arguments (toolset, clock, backend, system, trigger, ...), so the restart starts
// from scratch; `loop` holds the rest (card, key, fetchImpl, caps, ...). Returns the case's `outcome` (`scored`,
// `not_scored` after a second void, or `not_admitted`, with no log for the run refused), the last loop result and
// every run it opened. A proposed run's log stays open for approval and execution (ticket 17), so its open RunLog,
// which alone holds the writer lock, is returned as `log`. A crash (an error the loop doesn't know) is thrown, and the crash closer closes the log.
// `restart` starts at the restart instead, `{ run_id, head }` of the first attempt that ended void or crashed in an
// earlier process (ticket 20b): the batch runner closed it, and the ledger already holds its claim.
export async function runCase({ admission, dir, runId, header, open, restart = null, ...loop }) {
  const runs = [];
  let result = null, restartOf = restart;
  for (const attempt of restart ? [2] : [1, 2]) {
    const id = attempt === 1 ? runId : restartId(runId);
    let release;
    try { release = admission.admit(id); } catch (error) {
      if (error.message !== 'admission_refused') throw error;
      return { outcome: 'not_admitted', refused: id, result, runs };
    }
    const path = join(dir, `${id}.jsonl`);
    let log;
    try {
      log = createRunLog(path, { ...header, run_id: id, attempt, restart_of: restartOf });
      result = await runLoop({ ...loop, ...open(attempt), log, runId: id, budget: admission.budget });
    } finally { release(); }
    runs.push({ run_id: id, path, status: result.status });
    if (!VOID_STATUSES.has(result.status)) return { outcome: 'scored', result, runs, ...(result.status === 'proposed' && { log }) };
    restartOf = { run_id: id, head: verifyChain(readFileSync(path, 'utf8')).head };
  }
  return { outcome: 'not_scored', result, runs };
}
