import { requireThat } from '../db/benchmark/contracts.mjs';
import { readLog } from './batch.mjs';
import { canonicalJson } from './canonical.mjs';
import { restartId } from './run.mjs';
import { VOID_STATUSES, ZERO, closeCrashed, reopenRunLog, sha256 } from './run-log.mjs';

const retryable = status => status === 'crashed' || VOID_STATUSES.has(status);
const end = run => run.events.at(-1);
const open = run => run?.events.length > 0 && end(run).type !== 'closed';
const close = run => { closeCrashed(run.path); return attempt(run.dir, run.id); };

function attempt(dir, id) {
  const run = readLog(dir, id);
  if (!run) return null;
  requireThat(!run.broken, `session: damaged attempt ${id} at seq ${run.broken?.seq}`);
  const header = run.events[0];
  requireThat(!header || (header.type === 'header' && header.run_id === id), `session: different attempt in ${run.path}`);
  return { ...run, dir, id };
}

// Ticket 16 treats a claim without a header as a spent attempt. The original logical investigation keeps its id
// and count. Only an as-yet unclaimed attempt can run, even if recovery itself is killed.
export function recoverInvestigation({ dir, runId, claimed, clock }) {
  requireThat(typeof claimed === 'function', 'session: recovery needs the investigator claim ledger');
  const retryId = restartId(runId);
  const first = attempt(dir, runId), second = attempt(dir, retryId);
  const retryUsed = Boolean(second || claimed(retryId)), latest = retryUsed ? second : first;
  const priced = latest?.events.at(-1)?.type === 'priced_proposal' ? end(latest) : null;
  const attempts = [first, second].filter(r => r?.events.length).map(r => open(r) && !(r === latest && priced) ? close(r) : r);
  const runs = attempts.map(r => ({ run_id: r.id, path: r.path, status: r === latest && priced ? 'proposed' : end(r).status }));
  const last = attempts.at(-1);
  const now = attempts.reduce((latest, r) => r.events.reduce((at, e) => Math.max(at, e.clock ?? at), latest), clock.now());
  if (now > clock.now()) clock.advance(now - clock.now());
  // The price can be durable even if the writer died before binding it into the session.
  if (priced) return { start: false, runs, outcome: 'scored',
    ...(priced.proposal.effects.length > 0 && { expiry: priced.expiry }), ...reopenPrice(latest, priced) };
  if (!retryUsed) {
    if (!first && !claimed(runId)) return { start: true, runs };
    if (!last || retryable(end(last).status)) return { start: true, runs, restart: { run_id: runId, head: last?.head ?? ZERO } };
  }
  // A claimed retry with no complete header consumes the retry, even if the first attempt still has a useful log.
  const final = retryUsed ? attempts.find(r => r.id === retryId) : last;
  const status = final ? end(final).status : 'crashed';
  const proposal = status === 'proposed' ? final.events.find(e => e.type === 'proposal')?.arguments : null;
  return { start: false, runs, outcome: retryable(status) ? 'not_scored' : 'scored', result: { status, proposal } };
}

function pendingResult(events, priced) {
  const proposal = events.find(e => e.type === 'proposal');
  requireThat(proposal && priced.proposal_hash === sha256(canonicalJson(proposal.arguments)), 'session: pending price does not match the proposal');
  const outcomes = new Map(events.filter(e => e.type === 'send_outcome').map(e => [e.intent, e.settled_micros]));
  const lastAttempt = new Map(events.filter(e => e.type === 'send_attempt').map(e => [e.intent, e.seq]));
  const spent_micros = events.filter(e => e.type === 'send_attempt').reduce((total, e) => total
    + ((lastAttempt.get(e.intent) === e.seq ? outcomes.get(e.intent) : null) ?? e.reserved_micros), 0);
  return { proposal: proposal.arguments, turns: proposal.turn, calls: events.filter(e => e.type === 'call_outcome' && e.counted).length, spent_micros };
}

function reopenPrice(run, priced) {
  const result = { status: 'proposed', ...pendingResult(run.events, priced) };
  const { log } = reopenRunLog(run.path, { takeStale: true });
  return { log, result };
}

// The session points to the exact price it showed. A dead writer can leave only that price, or later records
// from a decision already in progress. Those records are evidence, never a reason to run the effects again.
export function recoverFix(dir, last) {
  const ref = last.runs.at(-1);
  requireThat(ref && [last.run_id, restartId(last.run_id)].includes(ref.run_id), 'session: pending run has no matching attempt');
  const run = attempt(dir, ref.run_id);
  const priced = run?.events.find(e => e.type === 'priced_proposal' && sha256(canonicalJson(e)) === ref.head);
  requireThat(priced && priced.expiry === last.expiry, 'session: pending price does not match the session log');
  if (end(run) !== priced) return { finished: open(run) ? close(run) : run };
  return { out: { runs: [{ path: run.path }], ...reopenPrice(run, priced) } };
}

export function recoveredExecution(events) {
  if (events.at(-1).status === 'crashed') return 'interrupted';
  if (!events.some(e => e.type === 'decision' && e.approved)) return null;
  const stopped = events.some(e => e.type === 'stop');
  const refused = events.some(e => e.type === 'guard_catch' || (e.type === 'op_outcome' && e.outcome === 'refused'));
  if (!stopped && !refused) return 'applied';
  const landed = events.some(e => e.type === 'op_outcome' && ['landed', 'reconciled'].includes(e.outcome));
  return landed ? 'partially_applied' : stopped ? 'stopped' : 'refused';
}
