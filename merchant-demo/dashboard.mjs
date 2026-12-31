// The merchant dashboard: one page that holds both stores (.scratch/merchant-dashboard/). It takes each store's incident from
// readIncident and works out nothing itself but its rounding and the height of a bar. Everything is in the page, so picking a
// store asks for nothing, and a refresh starts again at the first.
import { escapeHtml as h } from '../e1/view-html.mjs';
import { inr } from '../e1/notices.mjs';
import { DASHBOARD_STYLE } from './dashboard-style.mjs';

const LAKH = 1e7, NAMES = ['First store', 'Second store'];
const rupees = paise => inr(Math.round(paise / 100) * 100 || paise);
const time = (unix, options) => new Date(unix * 1000).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', ...options });
const date = unix => time(unix, { day: 'numeric', month: 'short' });
const hour = unix => time(unix, { hour: '2-digit', minute: '2-digit' });
const moment = unix => `${date(unix)}, ${hour(unix)}`;
// A day is 24 hours that end at the alert's hour. It has the date it ends on, and one that ends at midnight the date before.
const named = day => date(day.to - 1);
// Exact, because a rounded one could reach the alert's line on a day that did not.
const change = ({ below_pct: pct }) => pct === null ? 'none' : `${pct > 0 ? '−' : pct < 0 ? '+' : ''}${Math.abs(pct)}%`;

// What the gap is made of, without a part that is nothing. Its colours mean the same in the chart and in the bar under it.
const partsOf = ({ explained_paise, untimed_paise, unexplained_paise }) => [
  { part: 'uncounted', name: 'Paid, but not counted', paise: explained_paise, standing: 'Confirmed' },
  { part: 'untimed', name: 'Paid, but perhaps not on this day', paise: untimed_paise, standing: 'Unknown' },
  { part: 'missing', name: 'Unexplained', paise: unexplained_paise, standing: 'Unknown' },
].filter(({ paise }) => paise > 0);

// One day in the chart: what the store counted, a line for the week before, and on the alert's own day the parts of the gap
// between the two. `height` is an amount on the chart's one scale. One text says the day's figures to a pointer, a keyboard
// and a screen reader.
const dayBar = (day, parts, height) => {
  const { revenue_paise: counted, week_before: { revenue_paise: before } } = day;
  let base = counted;
  const stack = parts.map(({ part, paise }) => { const at = base; base += paise; return `<i class="${part}" style="bottom:${height(at)};height:${height(paise)}"></i>`; });
  const says = [`${rupees(counted)} counted`, ...parts.map(({ name, paise }) => `${rupees(paise)} ${name.toLowerCase()}`), `${rupees(before)} a week earlier`, `${moment(day.from)} to ${moment(day.to)}`];
  return `<div class="day${day.crossed ? ' crossed' : ''}${parts.length ? ' alerted' : ''}" tabindex="0" role="img" aria-label="${h(says.join('. '))}." data-says="${h(says.join('\n'))}">
<div class="tube"><i class="counted" style="height:${height(counted)}"></i>${stack.join('')}<i class="before" style="bottom:${height(before)}"></i>${day.crossed ? `<em style="bottom:${height(Math.max(counted, before))}">−${Math.round(day.below_pct)}%</em>` : ''}</div><span>${named(day)}</span></div>`;
};

const chart = ({ alert, gap, history: { days } }) => {
  const parts = partsOf(gap), last = days.at(-1), others = days.filter(day => day.crossed && day !== last);
  const top = Math.ceil(Math.max(...days.flatMap(day => [day.revenue_paise, day.week_before.revenue_paise])) / LAKH) * LAKH;
  const height = paise => `${(paise * 100 / top).toFixed(2)}%`, lines = [0, top / 2, top];
  const ends = hour(alert.now) === '00:00' ? 'midnight' : hour(alert.now);
  return `<div class="plot"><div class="axis" aria-hidden="true">${lines.map(paise => `<span style="bottom:${height(paise)}">${paise ? `₹${paise / LAKH}L` : '0'}</span>`).join('')}</div>
<div class="days" role="group" aria-label="Store revenue for each of seven days, beside the same hours a week earlier">${lines.map(paise => `<hr aria-hidden="true" style="bottom:${height(paise)}">`).join('')}
${days.map(day => dayBar(day, day === last ? parts : [], height)).join('\n')}</div></div>
<ul class="legend" aria-label="What the chart shows"><li><i class="counted"></i>Counted by the store</li><li><i class="before"></i>Same hours a week earlier</li>${parts.map(({ part, name }) => `<li><i class="${part}"></i>${name}</li>`).join('')}</ul>
<p class="note">Each day is the 24 hours that end at ${ends}. A day that is ${alert.threshold_pct}% or more down is marked.${others.length ? ` This demo did not investigate ${others.map(named).join(' or ')}.` : ''}</p>
<details><summary>Show the days as a table</summary><div class="scroll" tabindex="0" role="region" aria-label="The seven days"><table>
<thead><tr><th scope="col">Day</th><th scope="col">Counted</th><th scope="col">A week earlier</th><th scope="col">Change</th></tr></thead>
<tbody>${days.map(day => `<tr><th scope="row">${named(day)}</th><td>${inr(day.revenue_paise)}</td><td>${inr(day.week_before.revenue_paise)}</td><td>${change(day)}</td></tr>`).join('\n')}</tbody></table></div></details>`;
};

// Where the missing money went: the same parts, on a bar of their own that is the whole gap.
const gapBar = ({ alert, gap, history: { days } }) => {
  const parts = partsOf(gap);
  return `<section class="gap"><h2>Where the missing ${rupees(alert.gap_paise)} went on ${named(days.at(-1))}</h2>
<div class="split" aria-hidden="true">${parts.map(({ part, paise }) => `<i class="${part}" style="flex:${paise}"></i>`).join('')}</div>
<dl>${parts.map(({ part, name, paise, standing }) => `<div><dt><i class="${part}"></i>${name}</dt><dd><b>${rupees(paise)}</b><span class="standing ${standing.toLowerCase()}">${standing}</span></dd></div>`).join('')}</dl></section>`;
};

const down = ({ alert }) => `${Math.round(alert.gap_pct)}%`;
const storePage = (incident, n) => {
  const { alert, history: { days } } = incident, last = days.at(-1);
  return `<article data-store="${n}" aria-label="${NAMES[n]}"${n ? ' hidden' : ''}>
<header><h1>Store revenue is down ${down(incident)}</h1><p class="note">${NAMES[n]} at the alert, ${moment(alert.now)} IST</p></header>
<div class="grid"><section aria-label="Store revenue"><dl class="figures"><div><dt>Last 24 hours</dt><dd>${rupees(alert.dip_revenue_paise)}</dd></div><div><dt>A week earlier</dt><dd>${rupees(alert.comparison_revenue_paise)}</dd></div>
<div><dt>Paid orders</dt><dd>${last.paid_orders}<small>was ${last.week_before.paid_orders}</small></dd></div></dl>
${chart(incident)}</section>
${gapBar(incident)}</div></article>`;
};
const pick = (incident, n) => `<button type="button" data-pick="${n}" aria-current="${!n}"><b>${NAMES[n]}</b><span>Down ${down(incident)} on ${named(incident.history.days.at(-1))}</span></button>`;

// What is real, in one line that never leaves the window, which opens to who did what. Its words are true only of recordings
// whose 48 hours were simulated, so the page is made from nothing else.
const disclosure = `<div class="strip" role="region" aria-label="What is real"><details><summary>Simulated stores. Recorded AI investigations. No real money moves. <span>What is real?</span></summary>
<div class="real" tabindex="0" role="group" aria-label="Who did what"><p>An AI investigated each drop: it chose what to look up and explained the likely cause. No AI runs while you are here. Each drop was investigated three times, you see one of the three, and they did not all end the same way.</p>
<p>Ordinary code raised the alerts and worked out every figure. Both stores, their customers, their orders and their payments are made up.</p></div></details></div>`;

// The label of a day shows above it, or below where the notice leaves no room, and never over the notice. It goes
// with its day when the page scrolls, which Tab can do after it moves the focus. Escape puts a label away. Leaving the opened
// notice folds it, because it would lie over whatever has the focus next.
const CLIENT = `const all = q => [...document.querySelectorAll(q)], tip = document.querySelector('.tip'), strip = document.querySelector('.strip');
let day = null;
document.addEventListener('click', e => {
  const n = e.target.closest('[data-pick]')?.dataset.pick;
  if (n === undefined) return;
  for (const store of all('[data-store]')) store.hidden = store.dataset.store !== n;
  for (const button of all('[data-pick]')) button.setAttribute('aria-current', button.dataset.pick === n);
  scrollTo(0, 0);
});
const say = next => {
  day = next;
  tip.hidden = !day;
  if (!day) return;
  tip.textContent = day.dataset.says;
  const at = day.getBoundingClientRect(), left = at.left + (at.width - tip.offsetWidth) / 2, above = at.top - tip.offsetHeight - 6;
  tip.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - tip.offsetWidth - 8, left)) + 'px';
  tip.style.top = (above >= strip.getBoundingClientRect().bottom + 4 ? above : at.bottom + 30) + 'px';
};
document.addEventListener('pointerover', e => say(e.target.closest('.day')));
document.addEventListener('focusin', e => { if (!strip.contains(e.target)) strip.firstChild.open = false; say(e.target.closest('.day')); });
document.addEventListener('focusout', () => say(null));
document.addEventListener('scroll', () => say(day), { passive: true });
document.addEventListener('keydown', e => { if (e.key === 'Escape') say(null); });`;

// `incidents` are the two stores', in the order of the list. One without its seven days, or that is not a recording, is refused.
export const dashboardHtml = incidents => {
  if (incidents.length !== NAMES.length || !incidents.every(({ source, history }) => source.investigation.kind === 'recorded' && source.consequences.kind === 'simulated' && history)) {
    throw new Error('merchant dashboard: it needs two recorded incidents, each with its history');
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal: merchant dashboard</title><style>${DASHBOARD_STYLE}</style></head>
<body>${disclosure}
<div class="app"><nav aria-label="Stores"><p class="brand">CrossSignal</p>${incidents.map(pick).join('')}</nav>
<main><noscript><p>This page needs JavaScript to show the second store.</p></noscript>
${incidents.map(storePage).join('\n')}</main></div>
<div class="tip" aria-hidden="true" hidden></div>
<script type="module">${CLIENT}</script></body></html>
`;
};
