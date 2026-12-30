// The merchant dashboard's own figures: the seven days that end at an incident's alert, and every order placed in the
// last of them, both read from the recording's store. No model ran and none was asked: this is what a merchant's own
// screens would have shown at that hour. Nothing here says who the customer was.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openCaseClock } from '../e1/clock.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { storeRevenue } from '../e1/trigger.mjs';
import { snapshotWorld } from '../e1/verifier.mjs';

const DAY = 86400, WEEK = 7 * DAY;

// What the store counted in [from, from + 24 h): an order counts at the hour it was paid, as the trigger counts it.
const counted = (world, from) => ({ revenue_paise: storeRevenue(world, from, from + DAY),
  paid_orders: world.orders.filter(o => o.paid_at >= from && o.paid_at < from + DAY).length });

// `days` run from alert hour to alert hour, so the last one is the alert's own window and its figures are the alert's.
export async function historyOf({ world, key: { now }, rebuild }) {
  const days = Array.from({ length: 7 }, (_, i) => now - (7 - i) * DAY)
    .map(from => ({ from, to: from + DAY, ...counted(world, from), week_before: counted(world, from - WEEK) }));
  const dir = mkdtempSync(join(tmpdir(), 'merchant-demo-'));
  try {
    const sim = openSimulator({ world, clock: openCaseClock({ world, now }).now, journal: join(dir, 'history.sim.jsonl'), rebuild });
    try {
      const { orders, links, payments } = await snapshotWorld(sim.backend);
      const status = new Map(Object.values(payments).map(p => [p.order_id, p.status]));
      return { days, orders: Object.values(orders).filter(o => o.created_at >= now - DAY).sort((a, b) => a.created_at - b.created_at || a.woo_id - b.woo_id)
        .map(o => ({ id: o.woo_id, placed_at: o.created_at, paise: o.total_paise, status: o.status, payment: status.get(links[o.woo_id]) ?? null })) };
    } finally { sim.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
