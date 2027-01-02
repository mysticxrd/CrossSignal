// Picks out what the page needs from the committed incident. readIncident checks every figure against the recorded orders and
// stops the build if one does not fit.
import { readFileSync } from 'node:fs';
import { readIncident } from '../../merchant-demo/incident.mjs';

const INCIDENT = new URL('../../merchant-demo/incidents/paid-but-pending-recorded.json', import.meta.url);
const india = (at, options) => new Date(at * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const day = at => india(at, { day: 'numeric', month: 'long' });

export function pageData(raw = JSON.parse(readFileSync(INCIDENT, 'utf8'))) {
  const { alert, disclosure, findings, gap, history, proposal, steps } = readIncident(raw);
  const placedAt = new Map(history.orders.map(o => [o.id, o.placed_at]));
  const orders = proposal.orders.map(({ id, paise }) => ({ id, paise, time: india(placedAt.get(id), { hour: 'numeric', minute: '2-digit' }) }));
  const days = [...new Set(orders.map(({ id }) => day(placedAt.get(id))))];
  if (days.length > 1) throw new Error(`The table has one date in its heading, but the orders were placed on ${days.join(' and ')}`);
  return {
    orders, placed: days[0], until: `${india(alert.dip_window.to, { hour: 'numeric', hour12: true })} on ${day(alert.dip_window.to)}`,
    counted: alert.dip_revenue_paise, gap: alert.gap_paise, pct: Math.round(alert.gap_pct), stuck: gap.explained_paise, unexplained: gap.unexplained_paise,
    steps: steps.map(({ checked, learned }) => ({ checked, learned })),
    cause: findings.find(f => f.claim === 'cause').text, unknown: findings.filter(f => !f.claim).map(f => f.text),
    source: disclosure.investigation,
  };
}
