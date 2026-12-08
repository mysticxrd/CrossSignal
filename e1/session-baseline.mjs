// Ticket 28f (section 5 decision 11; owner's `baseline-event` and `baseline-figures`): the checklist baseline beside a
// fix proposal. Once a fix's `run_closed` is written, and before its notice, the session runs the checklist policy as
// a code run on its own simulator, on a clock that cannot move, so it reads the same records at the same case-clock
// second as the price. Its proposal is never priced into its log or decided: the log ends at the proposal and the
// session's `baseline` event binds that end by head. The event's figures are the kind and rupees of that proposal from
// the read-only pricing the grader uses, bound to it by hash. A baseline that cannot run is written as one that
// didn't, and the card goes on without it: it never blocks the decision.
import { closeSync, existsSync, readFileSync, unlinkSync } from 'node:fs';
import { canonicalJson } from './canonical.mjs';
import { readLog } from './batch.mjs';
import { closeCrashed, sha256 } from './run-log.mjs';
import { restartId } from './run.mjs';
import { readRun } from './session-fix.mjs';
import { priceProposal } from './tools/pricing.mjs';

export const baselineId = runId => `${runId}-checklist`;

// Lets a run log's writer go with no `closed` line: the log ends at its proposal and the session binds it by head.
// It lives here, not on RunLog, since e1/run-log.mjs is one of the sources the grader's version hashes; the lock is
// the `<log>.lock` file createRunLog took.
function detach(log) {
  if (log.closed) return;
  closeSync(log.fd); log.closed = true;
  unlinkSync(`${log.path}.lock`);
}

// The kind and rupees of the checklist's proposal as the backend shows them now, or null when pricing refuses it.
async function figuresOf(proposal, backend) {
  try {
    const { kind_of_action, recoverable_orders, recoverable_paise } = await priceProposal(proposal, { backend });
    return { proposal_hash: sha256(canonicalJson(proposal)), kind_of_action, recoverable_orders, recoverable_paise };
  } catch { return null; }
}

// What is left of the baseline on disk: its latest attempt, closed as crashed if no writer finished it, with no
// figures. `ours` frees a lock this process still holds on it (a run that threw); an earlier process's lock is stale.
function leftBehind(dir, id, { ours = false } = {}) {
  try {
    const [run_id, run] = [restartId(id), id].map(x => [x, readLog(dir, x)]).find(([, r]) => r) ?? [id, null];
    if (!run || run.broken || run.events.length === 0) return { run_id, status: 'crashed', head: null, figures: null };
    if (run.events.at(-1).type !== 'closed') {
      const lock = `${run.path}.lock`;
      if (ours && existsSync(lock) && JSON.parse(readFileSync(lock, 'utf8')).pid === process.pid) unlinkSync(lock);
      closeCrashed(run.path);
    }
    const { events, head } = readRun(run.path);
    return { run_id, status: events.at(-1).status, head, figures: null };
  } catch { return { run_id: id, status: 'crashed', head: null, figures: null }; }
}

// Runs `baseline` (a session `investigate` port on the checklist policy) for the fix proposal of `runId` in dip `dip`
// (its trigger record `record`) on `sim`, on `clock`, and returns the `baseline` event's `baseline` field:
// { run_id, status, head, figures }. It never throws: a baseline is always written, so the card is never held up.
// Nothing is run again for a run id already claimed: a reopened session binds what is on disk.
export async function runBaseline({ baseline, runId, dip, record, clock, dir, sim, world }) {
  const id = baselineId(runId);
  let out;
  try {
    if (baseline.claimed(id) || baseline.claimed(restartId(id))) return leftBehind(dir, id);
    out = await baseline({ runId: id, dip, record, clock, dir, sim, world });
    const last = out.runs.at(-1) ?? null;
    if (out.log) detach(out.log);
    return { run_id: last?.run_id ?? id, status: out.result?.status ?? out.outcome, head: last ? readRun(last.path).head : null,
      figures: out.log ? await figuresOf(out.result.proposal, sim.backend) : null };
  } catch {
    return { ...leftBehind(dir, id, { ours: true }), status: 'harness_error' };
  }
}
