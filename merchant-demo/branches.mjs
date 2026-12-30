// Tickets 11 and 14: what follows a decision on a recorded incident, or its advice to change nothing. The simulator carries
// it out on a fresh copy of the recording's own store, by the path a real run takes (e1/approval.mjs, e1/executor.mjs,
// e1/watch.mjs). No model runs. Changing nothing is a proposal with no effects, approved as the recorded run approved it.
// An approval's values are read from the store afterwards. A rejection's are fixed, once the store's hash shows no change.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { decide, fixedRule, pricedProposal } from '../e1/approval.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';
import { execute } from '../e1/executor.mjs';
import { gapAt } from '../e1/finish.mjs';
import { createRunLog, verifyChain } from '../e1/run-log.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { snapshotWorld } from '../e1/verifier.mjs';
import { watchResult } from '../e1/watch.mjs';

// The orders a store has pending although Razorpay holds the money for them, by order number.
async function stuckOrders(backend) {
  const { orders, links, payments } = await snapshotWorld(backend);
  const paid = new Set(Object.values(payments).filter(p => p.status === 'captured').map(p => p.order_id));
  return new Map(Object.values(orders).filter(o => o.status === 'pending' && paid.has(links[o.woo_id]))
    .map(o => [o.woo_id, { id: o.woo_id, placed_at: o.created_at, paise: o.total_paise }]));
}

// One branch of `store` (demoStore's shape). `follows` is the recording's log hash, and `starts_at` the state its own
// decision saw, which the fresh store must match.
export async function runBranch({ store, proposal, approved, follows, starts_at }) {
  const { id, key, world, rebuild } = store, dir = mkdtempSync(join(tmpdir(), 'merchant-demo-')), path = join(dir, 'run.jsonl');
  const header = { run_id: `${id}-${!proposal.effects.length ? 'monitor' : approved ? 'approve' : 'reject'}`, world_version: key.world_version, case_id: id, world: 'simulated' };
  const clock = openCaseClock({ world, now: key.now }), log = createRunLog(path, header);
  const sim = openSimulator({ world, clock: clock.now, journal: join(dir, 'run.sim.jsonl'), rebuild }), { backend, stateHash } = sim;
  try {
    requireThat(stateHash() === starts_at, 'merchant demo: the store is not the one the recording’s decision saw');
    const before = await stuckOrders(backend), priced = await pricedProposal(proposal, { backend, gapPaise: gapAt(world, key.now) });
    await decide({ log, header, priced, backend, controls: NO_CONTROLS, stateHash, by: { ...fixedRule(priced), approved } });
    const { status, refusal } = await execute({ log, events: verifyChain(readFileSync(path, 'utf8')).events, proposal, backend, controls: NO_CONTROLS });
    if (!approved) {
      requireThat(refusal === 'not_approved' && stateHash() === starts_at, 'merchant demo: rejecting changed the store');
      return { follows, applied: [], connection_repaired: false, newly_stuck: null, windows: [] };
    }
    requireThat(status === 'applied', `merchant demo: the approved fix was ${status} (${refusal})`);
    const orders = proposal.effects.filter(e => e.type === 'mark_orders_paid').flatMap(e => e.order_ids), applied = [];
    for (const order of orders) if ((await backend.wcGetOrder(order)).body.status === 'processing') applied.push(order);
    const { windows } = await watchResult({ backend, clock, events: [], calendar: world.calendar });
    requireThat(proposal.effects.length || stateHash() === starts_at, 'merchant demo: changing nothing changed the store');
    // The watch has moved the clock 48 hours on. An order stuck before the decision is the fix's business, not a new one.
    const fresh = [...(await stuckOrders(backend)).values()].filter(({ id }) => !before.has(id));
    return { follows, applied,
      // A repair that was carried out and holds 48 hours on. A connection that is only working was not repaired, and a broken
      // one still reads as active at the alert: Razorpay switches it off after a day of failures.
      connection_repaired: proposal.effects.some(e => e.type === 'enable_webhook') && (await backend.fetchWebhook()).body.active,
      newly_stuck: fresh.sort((a, b) => a.placed_at - b.placed_at || a.id - b.id),
      windows: windows.map(({ from, to, revenue_paise, sale_week, weeks }) => ({ from, to, revenue_paise, sale_week, weeks })) };
  } finally {
    try { sim.close(); log.close('crashed'); } finally { rmSync(dir, { recursive: true, force: true }); }
  }
}
