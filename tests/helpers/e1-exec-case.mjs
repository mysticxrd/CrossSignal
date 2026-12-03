// A run log up to an approved capture proposal, for the executor's tests and the child they kill. The case is the
// first committed development case that captures at least three payments; the proposal is its oracle proposal cut to
// the capture effect, the one effect ticket 18a applies. Every figure comes from the committed keys.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDaily } from '../../db/benchmark/ga4-daily.mjs';
import { decide, fixedRule, pricedProposal } from '../../e1/approval.mjs';
import { buildCase } from '../../e1/case.mjs';
import { oracleProposal } from '../../e1/grader/grade.mjs';
import { createRunLog, verifyChain } from '../../e1/run-log.mjs';
import { journalPathFor, openSimulator } from '../../e1/simulator.mjs';
import { keysPath } from '../../scripts/run-e1-world-report.mjs';

let cached = null;
export function captureCase() {
  if (cached) return cached;
  const c = JSON.parse(readFileSync(keysPath, 'utf8')).cases
    .find(x => x.key.effects.includes('capture_payments') && x.key.recoverable_orders.length >= 3);
  const spec = { ...c.spec, rows: loadDaily() };
  delete spec.from;
  const full = oracleProposal(c.key);
  cached = { id: c.id, key: c.key, world: buildCase(spec), full,
    proposal: { ...full, effects: full.effects.filter(e => e.type === 'capture_payments') } };
  return cached;
}

export const runLogPath = dir => join(dir, 'r_exec.jsonl');
export const openSim = (dir, extra = {}) => {
  const { world, key } = captureCase();
  return openSimulator({ world, journal: journalPathFor(runLogPath(dir)), clock: () => key.now, ...extra });
};
export const readEvents = path => verifyChain(readFileSync(path, 'utf8')).events;
// The simulator journal's landed writes, as { op, payment_id }.
export const landedWrites = dir => readFileSync(journalPathFor(runLogPath(dir)), 'utf8').trimEnd().split('\n')
  .map(line => JSON.parse(line)).filter(e => e.type === 'op').map(e => ({ op: e.op, payment_id: e.args.payment_id }));

// Opens the run log and the simulator in `dir`, lets `before(backend)` change the world, then prices and approves
// `proposal` under the fixed rule. Returns the open log and simulator.
export async function approvedRun(dir, { proposal = captureCase().proposal, before = async () => {}, sim = openSim(dir) } = {}) {
  const { key } = captureCase();
  await before(sim.backend);
  const header = { run_id: 'r_exec', case_id: key.case_id, world_version: key.world_version, world: 'simulated' };
  const log = createRunLog(runLogPath(dir), header);
  // What the loop writes when a valid propose ends it, reduced to the fields cardinality counts.
  log.append('proposal', { turn: 1, forced: false, arguments: proposal });
  const priced = await pricedProposal(proposal, { backend: sim.backend });
  await decide({ log, header, priced, backend: sim.backend, stateHash: sim.stateHash, by: fixedRule(priced) });
  return { sim, log, proposal, events: () => readEvents(runLogPath(dir)) };
}
