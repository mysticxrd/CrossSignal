import { readFileSync } from 'node:fs';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { canonicalJson } from './canonical.mjs';
import { sha256, verifyChain } from './run-log.mjs';

export function readRun(path) {
  const chain = verifyChain(readFileSync(path, 'utf8'));
  requireThat(chain.ok, `session: broken run log ${path}`);
  return chain;
}

// The price the merchant sees is the run log's existing price, bound by the same hash the executor checks.
export function readPricedFix(path) {
  const event = readRun(path).events.at(-1);
  requireThat(event?.type === 'priced_proposal', 'session: no pending priced proposal');
  const priced = { ...event };
  for (const field of ['type', 'seq', 'prev']) delete priced[field];
  return { event, priced, priced_hash: sha256(canonicalJson(priced)) };
}

// A run's customer updates enter the masked outbox when the session records the finished fix.
export function customerOutbox(events, runTextFor, cursor = Infinity) {
  return events.filter(e => e.type === 'fix_finished' && e.seq <= cursor).flatMap(e => {
    const { run_id, seq, head } = e.run;
    const lines = runTextFor(run_id).split('\n').slice(0, seq + 1);
    const chain = verifyChain(`${lines.join('\n')}\n`);
    requireThat(chain.ok && chain.head === head && chain.events[0]?.run_id === run_id
      && chain.events.at(-1)?.type === 'closed',
      `session: customer outbox run does not match ${run_id}`);
    const run = chain.events;
    const landed = new Set(run.filter(x => x.type === 'op_outcome' && ['landed', 'reconciled'].includes(x.outcome)).map(x => x.intent));
    const mismatches = run.find(x => x.type === 'verification')?.mismatch ?? [];
    const contradicted = new Set(mismatches.filter(x => x.op === 'notify' && x.key).map(x => x.key));
    return run.filter(x => x.type === 'op_intent' && x.op === 'notify' && landed.has(x.seq) && !contradicted.has(x.key)).map(x => ({
      recipient: `customer of order #${x.order_id}`, template: x.template, channel: 'simulated_outbox', sent: false,
    }));
  });
}
