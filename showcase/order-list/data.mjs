// Turns the committed incident into the few numbers the page needs. Nothing here is typed by hand: each total is added up again
// from the orders, and the build stops if one disagrees with the alert.
import { readFileSync } from 'node:fs';

const INCIDENT = new URL('../../merchant-demo/incidents/paid-but-pending-recorded.json', import.meta.url);
const sum = list => list.reduce((total, { paise }) => total + paise, 0);
const same = (what, a, b) => { if (a !== b) throw new Error(`${what}: ${a} is not ${b}`); };
const india = (at, options) => new Date(at * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const day = at => india(at, { day: 'numeric', month: 'long' });

export function pageData(incident = JSON.parse(readFileSync(INCIDENT, 'utf8'))) {
  const { alert, proposal, steps, findings, source } = incident;
  const paid = incident.history.orders.filter(o => o.payment === 'captured').sort((a, b) => a.placed_at - b.placed_at);
  const stuck = paid.filter(o => o.status === 'pending'), counted = paid.filter(o => o.status === 'processing');
  same('counted revenue', sum(counted), alert.dip_revenue_paise);
  same('uncounted orders', stuck.map(o => o.id).join(), proposal.orders.map(o => o.id).join());
  same('every paid order', counted.length + stuck.length, paid.length);
  const placed = day(stuck[0].placed_at);
  for (const o of stuck) same(`the day of order ${o.id}`, day(o.placed_at), placed);
  return {
    orders: stuck.map(({ id, paise, placed_at }) => ({ id, paise, time: india(placed_at, { hour: 'numeric', minute: '2-digit' }) })),
    placed, until: `${india(alert.dip_window.to, { hour: 'numeric', hour12: true })} on ${day(alert.dip_window.to)}`,
    counted: alert.dip_revenue_paise, gap: alert.gap_paise, pct: Math.round(alert.gap_pct), stuck: sum(stuck), unexplained: alert.gap_paise - sum(stuck),
    steps: steps.map(({ checked, learned }) => ({ checked, learned })),
    cause: findings.find(f => f.claim === 'cause').text, unknown: findings.filter(f => !f.claim).map(f => f.text),
    recorded: source.investigation.recorded_on,
  };
}
