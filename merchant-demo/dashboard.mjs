// The merchant dashboard: one page that holds both stores (.scratch/merchant-dashboard/). It takes each store's incident from
// readIncident and works out nothing itself but its rounding and the height of a bar. Everything is in the page, so picking a
// store, deciding and looking 48 hours later ask for nothing, and a refresh starts again.
import { EXPLORER_CSS, explorerHtml } from '../e1/merchant-explorer.mjs';
import { escapeHtml as h } from '../e1/view-html.mjs';
import { inr } from '../e1/notices.mjs';
import { DASHBOARD_STYLE } from './dashboard-style.mjs';
import explorerClient from './explorer-client.json' with { type: 'json' };
import { investigation, tabs } from './tabs.mjs';
import { FIXED, NOW, RECOVERED, REPAIRED, UNFIXED, asked, changedTitle, count, date, hour, limitList, limits, moment, on, rupees, stillUnpaid, them, unrepaired } from './words.mjs';

const LAKH = 1e7, NAMES = ['First store', 'Second store'], REPO = 'https://github.com/mysticxrd/CrossSignal';
const stamp = (unix, text) => `<time datetime="${new Date(unix * 1000).toISOString()}">${text(unix)}</time>`;
// A day is 24 hours that end at the alert's hour. It has the date it ends on, and one that ends at midnight the date before.
const named = day => date(day.to - 1);
// Exact, because a rounded one could reach the alert's line on a day that did not.
const change = ({ below_pct: pct }) => pct === null ? 'none' : `${pct > 0 ? '−' : pct < 0 ? '+' : ''}${Math.abs(pct)}%`;

// The one prepared result that has a follow-up: an approval's, or watching's where there was nothing to approve.
const ahead = ({ branches }) => branches.approve ?? branches.monitor;
const verdict = ({ revenue: { fixed, reason } }) => { const [answer, rule] = RECOVERED[reason ?? fixed]; return { answer, rule, back: fixed === 'resolved' }; };

// What the gap is made of, without a part that is nothing. Its colours mean the same in the chart and in the rows above it.
// An approval does not change the day the money went missing: it counts from the hour of the approval, so its part of that day
// stays, in another colour.
const UNCOUNTED = 'Paid, but not counted';
const partsOf = ({ explained_paise, untimed_paise, unexplained_paise }, fixed) => [
  { part: fixed ? 'corrected' : 'uncounted', name: fixed ? 'Counted since you approved' : UNCOUNTED, paise: explained_paise },
  { part: 'untimed', name: 'Paid, but perhaps not on this day', paise: untimed_paise },
  { part: 'missing', name: 'Unexplained', paise: unexplained_paise },
].filter(({ paise }) => paise > 0);
// What differs once the orders are marked as paid, drawn both ways where there is something to approve.
const bothWays = (incident, draw) => incident.proposal ? draw(partsOf(incident.gap), on(UNFIXED)) + draw(partsOf(incident.gap, true), on(FIXED)) : draw(partsOf(incident.gap), '');

// One day in the chart: what the store counted, a line for the week before, and on the alert's own day the parts of the gap
// between the two. `height` is an amount on the chart's one scale. One text says the day's figures to a pointer, a keyboard
// and a screen reader. A `quiet` day gives up its date where there is no room for all.
const dayBar = (day, parts, height, quiet, shown = '') => {
  const { revenue_paise: counted, week_before: { revenue_paise: before } } = day;
  let base = counted;
  const stack = parts.map(({ part, paise }) => { const at = base; base += paise; return `<i class="${part}" style="bottom:${height(at)};height:${height(paise)}"></i>`; });
  const says = [`${rupees(counted)} counted`, ...parts.map(({ name, paise, orders }) => `${rupees(paise)} ${name.toLowerCase()}${orders ? ` (${count(orders)})` : ''}`), `${rupees(before)} a week earlier`, `${moment(day.from)} to ${moment(day.to)}`];
  return `<div class="day${day.crossed ? ' crossed' : ''}${parts.some(({ orders }) => !orders) ? ' alerted' : ''}${quiet ? ' quiet' : ''}"${shown} tabindex="0" role="img" aria-label="${h(says.join('. '))}." data-says="${h(says.join('\n'))}">
<div class="tube"><i class="counted" style="height:${height(counted)}"></i>${stack.join('')}<i class="before" style="bottom:${height(before)}"></i>${day.crossed ? `<em style="bottom:${height(Math.max(counted, before))}">−${Math.round(day.below_pct)}%</em>` : ''}</div><span>${named(day)}</span></div>`;
};

// The days after the alert are in the chart from the start, on its one scale, so that no bar changes its height when they show.
const chart = incident => {
  const { alert, history: { days } } = incident, { days: after, newly_stuck: { list } } = ahead(incident);
  const last = days.at(-1), others = days.filter(day => day.crossed && day !== last), all = [...days, ...after];
  const top = Math.ceil(Math.max(...all.flatMap(day => [day.revenue_paise + (day.stuck?.paise ?? 0), day.week_before.revenue_paise])) / LAKH) * LAKH;
  const height = paise => `${(paise * 100 / top).toFixed(2)}%`, lines = [0, top / 2, top];
  const quiet = all.map((day, i) => !day.crossed && (i % 2 === 1 || [all[i - 1], all[i + 1]].some(next => next?.crossed)));
  const stuck = ({ stuck: { paise, orders } }) => paise ? [{ part: 'uncounted', name: UNCOUNTED, paise, orders }] : [];
  const ends = hour(alert.now) === '00:00' ? 'midnight' : hour(alert.now);
  const key = ({ part, name }, shown = '') => `<li${shown}><i class="${part}"></i>${name}</li>`;
  const row = (day, shown = '') => `<tr${shown}><th scope="row">${named(day)}</th><td>${inr(day.revenue_paise)}</td><td>${inr(day.week_before.revenue_paise)}</td><td>${change(day)}</td></tr>`;
  return `<div class="plot"><div class="axis" aria-hidden="true">${lines.map(paise => `<span style="bottom:${height(paise)}">${paise ? `₹${paise / LAKH}L` : '0'}</span>`).join('')}</div>
<div class="days" role="group" aria-label="Store revenue for each day, beside the same hours a week earlier">${lines.map(paise => `<hr aria-hidden="true" style="bottom:${height(paise)}">`).join('')}
${days.slice(0, -1).map((day, i) => dayBar(day, [], height, quiet[i])).join('\n')}
${bothWays(incident, (parts, shown) => dayBar(last, parts, height, false, shown))}
${after.map((day, i) => dayBar(day, stuck(day), height, quiet[days.length + i], on('later'))).join('\n')}</div></div>
<ul class="legend" aria-label="What the chart shows">${key({ part: 'counted', name: 'Counted by the store' })}${key({ part: 'before', name: 'Same hours a week earlier' })}${bothWays(incident, (parts, shown) => parts.map(part => key(part, shown)).join(''))}${after.some(day => day.stuck.paise) ? key({ part: 'uncounted', name: UNCOUNTED }, on('later')) : ''}</ul>
<p class="note">Each day is the 24 hours that end at ${ends}. A day that is ${alert.threshold_pct}% or more down is marked.${others.length ? ` This demo did not investigate ${others.map(named).join(' or ')}.` : ''}${after.some(day => day.stuck.paise) ? `<span${on('later')}> An order that got stuck is on the day it was placed${list.some(o => o.placed_at < alert.now) ? ', or on the first day after the alert if that was earlier' : ''}.</span>` : ''}</p>
<details><summary>Show the days as a table</summary><div class="scroll" tabindex="0" role="region" aria-label="The days"><table>
<thead><tr><th scope="col">Day</th><th scope="col">Counted</th><th scope="col">A week earlier</th><th scope="col">Change</th></tr></thead>
<tbody>${[...days.map(day => row(day)), ...after.map(day => row(day, on('later')))].join('\n')}</tbody></table></div></details>`;
};

const down = ({ alert }) => `${Math.round(alert.gap_pct)}%`;
const stuckTitle = ({ newly_stuck: { orders } }) => orders ? `${orders} paid order${orders === 1 ? ' is' : 's are'} stuck` : 'No paid orders are stuck';
// Opens the orders tab at the stuck ones, from where the page counts them.
const seeStuck = n => `<button type="button" class="link" data-tab="orders" data-show="stuck">See the ${count(n)}</button>`;
const average = weeks => weeks === 1 ? 'one earlier week' : `the average of ${weeks} earlier weeks`;

const header = (incident, n) => {
  const { alert, proposal } = incident, result = ahead(incident), { newly_stuck: { orders, paise }, windows } = result, { to } = windows.at(-1), { answer, back } = verdict(result);
  const at = (later, name, unix) => `<button type="button" data-time="${later}" aria-pressed="${!later}">${name}<small>${moment(unix)}</small></button>`;
  return `<header><div><div${on(NOW)}><h1 tabindex="-1">Store revenue is down ${down(incident)}</h1><p class="note">${rupees(alert.gap_paise)} less than a week earlier, in the 24 hours to ${moment(alert.now)} IST</p></div>
<div${on('later')}><h1 tabindex="-1">${stuckTitle(result)}${orders ? '' : `, ${back ? 'and' : 'but'} ${answer}`}</h1>${orders ? `<p>Customers paid ${rupees(paise)} for ${them({ length: orders })}, and your store does not count it. ${seeStuck(orders)}</p>` : ''}<p class="note">${NAMES[n]} 48 hours later, ${moment(to)} IST</p></div></div>
<div class="when"><div role="group" aria-label="When to look">${at(0, 'At the alert', alert.now)}${at(1, '48 hours later', to)}</div>${proposal ? `<p class="note"${on('open asking')}>48 hours later opens if you approve.</p><p class="note"${on('approve')}>48 hours later is open now.</p><p class="note"${on('reject')}>The incident is closed, so nobody looked again.</p>` : ''}</div></header>`;
};

// The store's record beside Razorpay's, on one scale. Each row is the one above it, less a part that is drawn and named. The stuck
// orders are drawn at their full worth, which can be more than the drop. Where the evidence has no total from Razorpay in rupees,
// the rows compare orders.
const stuckOf = ({ history: { orders } }) => orders.filter(o => o.group === 'stuck');
const worth = orders => orders.reduce((sum, o) => sum + o.paise, 0);
const books = incident => {
  const { alert, took, gap, proposal, history: { days } } = incident, last = days.at(-1), after = ahead(incident).days.at(-1), stuck = stuckOf(incident);
  const row = (name, amount, small, whole, parts, whys = []) => {
    const width = n => `${(n * 100 / whole).toFixed(2)}%`, drawn = parts.filter(([, n]) => n > 0);
    return `<li><p class="who">${name}</p><p class="sum"><b>${amount}</b>${small && `<small>${small}</small>`}</p><div class="track" aria-hidden="true">${drawn.map(([part, n]) => `<i class="${part}" style="width:${width(n)}"></i>`).join('')}</div>${whys.length ? `<p class="why" style="--end:${width(drawn.reduce((sum, [, n]) => sum + n, 0))}">${whys.map(why => `<span>${why}</span>`).join('')}</p>` : ''}</li>`;
  };
  const list = (states, rows) => `<ol class="books" role="list"${on(states)}>${rows.join('\n')}</ol>`;
  const before = last.week_before.paid_orders, usual = alert.comparison_revenue_paise, counted = alert.dip_revenue_paise, fewer = before - took.payments;
  const short = usual - took.paise, top = Math.max(usual, took.paise);
  const same = 'The same, so no paid order is stuck';
  const inRupees = (part, why) => [row('A week earlier', rupees(usual), count(before), top, [['took', usual]]),
    row('Razorpay took', rupees(took.paise), '', top, [['took', took.paise], ['missing', short]], [short > 0 ? `<b>${rupees(short)}</b> less than a week earlier, unexplained` : short ? `<b>${rupees(-short)}</b> more than a week earlier` : 'The same as a week earlier']),
    row('Your store counted', rupees(counted), count(last.paid_orders), top, [['counted', counted], [part, worth(stuck) - gap.untimed_paise], ['untimed', gap.untimed_paise]],
      stuck.length ? [`<b>${rupees(worth(stuck))}</b> ${why}`, gap.untimed_paise && `<b>${rupees(gap.untimed_paise)}</b> of it perhaps not paid on this day`].filter(Boolean) : [same])];
  const inOrders = () => [row('A week earlier', count(before), rupees(usual), before, [['took', before]]),
    row('Razorpay took', `${took.payments} payment${took.payments === 1 ? '' : 's'}`, '', before, [['took', took.payments], ['missing', fewer]], [`<b>${fewer} fewer</b> than a week earlier, unexplained`]),
    row('Your store counted', count(last.paid_orders), rupees(counted), before, [['counted', last.paid_orders]], [same])];
  const uncounted = n => `paid, but not counted: ${count(n)}`, whole = Math.max(after.week_before.revenue_paise, after.revenue_paise + after.stuck.paise);
  return `<section aria-label="What the store counted, compared">${took.paise === null ? list(NOW, inOrders())
    : proposal ? list(UNFIXED, inRupees('uncounted', uncounted(stuck.length))) + list('approve', inRupees('corrected', 'counted since you approved')) : list(NOW, inRupees('uncounted', ''))}
${list('later', [row('A week earlier', rupees(after.week_before.revenue_paise), count(after.week_before.paid_orders), whole, [['took', after.week_before.revenue_paise]]),
    row('Counted, last 24 hours', rupees(after.revenue_paise), '', whole, [['counted', after.revenue_paise], ['uncounted', after.stuck.paise]], [after.stuck.paise ? `<b>${rupees(after.stuck.paise)}</b> ${uncounted(after.stuck.orders)}` : 'No paid order got stuck in these 24 hours'])])}</section>`;
};

// The one place a person decides, and where the answer shows. Approving asks once more, with every order and its worth. No
// limit is folded away in any state.
const card = incident => {
  const { gap, proposal, branches } = incident, result = ahead(incident), { days, windows } = result, { answer, rule, back } = verdict(result);
  const face = (states, title, body, buttons = '') => `<div${on(states)}><h2 tabindex="-1">${title}</h2>\n${body}${buttons && `\n<p class="ways">${buttons}</p>`}</div>`;
  const go = (to, name, kind = '') => `<button type="button" data-go="${to}"${kind && ` class="${kind}"`}>${name}</button>`;
  const later = '<button type="button" data-time="1" class="main">See 48 hours later</button>', again = go('open', 'Start again');
  const line = (name, cell) => `<tr><th scope="row">${name}</th>${days.map((day, i) => `<td>${cell(day, windows[i])}</td>`).join('')}</tr>`;
  const compared = `<table><thead><tr><td></td>${days.map(day => `<th scope="col">${named(day)}</th>`).join('')}</tr></thead><tbody>${line('Counted', day => rupees(day.revenue_paise))}
${line(UNCOUNTED, ({ stuck }) => `${rupees(stuck.paise)}<small>${count(stuck.orders)}</small>`)}${line(`Against ${average(windows[0].weeks.length)}`, (_, w) => change(w))}${line('Against one week earlier', change)}</tbody></table>`;
  const checked = extra => `${compared}\n<p class="note">Usual is ${average(windows[0].weeks.length)}. ${rule}${extra}</p>`;
  if (!proposal) return `<section class="card" aria-label="What to do">${face('open', 'Change nothing and keep watching', `<p>The investigation found nothing to repair in your store, so there is nothing to approve.</p>
${limitList([[`${rupees(gap.unexplained_paise)} of the drop stays unexplained`, 'No record proves what caused it.']])}`, later)}
${face('later', `Compared with usual, ${answer}`, `${checked('')}\n${limitList([back ? ['Nothing shows that the drop’s cause has gone', 'Nothing in your store was changed.'] : ['Nothing in your store was changed']])}`)}</section>`;
  const { orders } = proposal, total = rupees(proposal.recoverable_paise), repaired = result.connection_repaired ? `\n<p>${REPAIRED}</p>` : '';
  return `<section class="card" aria-label="Your decision">${face('open', `${asked(proposal)}?`, `<p>Customers have already paid ${total} for ${them(orders)}. Nobody is charged again. ${seeStuck(orders.length)}</p>
${limitList(limits(proposal, gap), 'Before you decide')}`, go('asking', 'Approve', 'main') + go('reject', 'Reject'))}
${face('asking', `Approve ${orders.length === 1 ? 'this order' : `these ${count(orders.length)}`}, worth ${total}?`, `<ul class="orders">${orders.map(({ id, paise }) => `<li><span>Order ${id}</span><span>${inr(paise)}</span></li>`).join('')}<li><b>Total</b><b>${inr(proposal.recoverable_paise)}</b></li></ul>
${limitList(limits(proposal, gap), 'Before you decide')}`, go('approve', `Yes, ${asked(proposal).replace(/^./, first => first.toLowerCase())}`, 'main') + go('open', 'Go back'))}
${face('approve', changedTitle(proposal, result), `<p>Your store now counts ${total} that customers had already paid. It counts from the hour you approved, so the figures for ${named(incident.history.days.at(-1))} stay as they were.</p>${repaired}
${limitList([unrepaired(proposal, result), ['This does not mean that your store’s revenue is back']])}`, later + again)}
${face('reject', 'You rejected the fix, so nothing was changed', `<p>This incident is closed.</p>\n${limitList([stillUnpaid(orders, `Customers have already paid for ${them(orders)}.`), unrepaired(proposal, branches.reject)])}`, again)}
${face('later', `Compared with usual, ${answer}`, `${checked(` ${named(days[0])} includes ${total} from the ${count(orders.length)} you approved.`)}${repaired}
${limitList([unrepaired(proposal, result), back && ['Nothing shows that the fix is why revenue is back']])}`, again)}</section>`;
};

// What happened, newest first. Only the alert and the follow-up have an hour of their own.
const activity = incident => {
  const { alert, proposal, steps } = incident, result = ahead(incident), day = alert.now;
  const item = (states, unix, text, title, detail) => `<li${states && on(states)}>${stamp(unix, text)}<div><b>${title}</b><p>${detail}</p></div></li>`;
  const events = [item('', day, moment, `Store revenue was down ${down(incident)}`, `The store counted ${rupees(alert.dip_revenue_paise)} in 24 hours, against ${rupees(alert.comparison_revenue_paise)} a week earlier.`),
    item('', day, date, `An AI investigated, in ${steps.length} checks`, proposal ? `It recommended one fix: ${asked(proposal).replace(/^./, first => first.toLowerCase())}.` : 'It found nothing to repair, so it recommended changing nothing.')];
  if (proposal) {
    events.push(item('open asking', day, date, 'Waiting for your decision', 'Nothing has been changed.'),
      item(FIXED, day, date, 'You approved the fix', `${changedTitle(proposal, result)}. The store now counts ${rupees(proposal.recoverable_paise)} more.`),
      item('reject', day, date, 'You rejected the fix', 'Nothing was changed, and the incident is closed.'));
  }
  events.push(...result.days.map(({ to, revenue_paise, stuck }) => item('later', to, moment, `The store counted ${rupees(revenue_paise)} in 24 hours`, stuck.orders ? `${count(stuck.orders)} got stuck: customers paid ${rupees(stuck.paise)} that it does not count.` : 'No paid orders got stuck.')),
    item('later', result.windows.at(-1).to, moment, `The 48-hour check: ${stuckTitle(result).replace(/^No/, 'no')}`, `Compared with usual, ${verdict(result).answer}.`));
  return `<ol class="activity">${events.reverse().join('\n')}</ol>`;
};

// `opens` is the store that shows first.
const storePage = (incident, n, opens) => `<article data-store="${n}" data-opens="${incident.proposal ? FIXED : 'open later'}" aria-label="${NAMES[n]}"${n === opens ? '' : ' hidden'}>
${header(incident, n)}
<div class="grid">${books(incident)}
${card(incident)}
<section><h2>Day by day</h2>${chart(incident)}</section>
${tabs(incident, n, activity(incident))}</div></article>`;
const pick = (incident, n, opens) => {
  const tag = (states, text) => `<em${on(states)}>${text}</em>`;
  return `<button type="button" data-pick="${n}" aria-current="${n === opens}"><b>${NAMES[n]}</b><span>Down ${down(incident)} on ${named(incident.history.days.at(-1))}</span>
${incident.proposal ? tag('open asking', 'Needs your decision') + tag('approve', 'Approved') + tag('reject', 'Rejected') : tag('open', 'Nothing to approve')}${tag('later', stuckTitle(ahead(incident)))}</button>`;
};

// What is real, in one line that never leaves the window, which opens to who did what. Its words are true only of recordings
// whose 48 hours were simulated, so the page is made from nothing else.
const disclosure = `<div class="strip" role="region" aria-label="What is real"><details><summary>Simulated stores. Recorded AI investigations. No real money moves. <span>What is real?</span></summary>
<div class="real" tabindex="0" role="group" aria-label="Who did what"><p>An AI investigated each drop: it chose what to look up and explained the likely cause. No AI runs while you are here. Each drop was investigated three times, you see one of the three, and they did not all end the same way. People worded the checks and findings you read.</p>
<p>Ordinary code raised the alerts, worked out every figure, and sorted the findings into Confirmed, Likely and Unknown. What follows each decision was prepared beforehand in a simulator, and your choice only picks which result you see. Both stores, their customers, their orders and their payments are made up.</p></div></details></div>`;

// The label of a day shows above it, or below where the notice leaves no room, and never over the notice. It goes
// with its day when the page scrolls, which Tab can do after it moves the focus. Escape puts a label away. Leaving the opened
// notice folds it, because it would lie over whatever has the focus next.
//
// The evidence panel (e1/merchant-explorer-client.mjs) is in the same script, and the page's part is a block because both name
// things alike. The page puts the finding's own words, or the check's, above the evidence it opens. The panel belongs to
// what it was opened from, so any other press on the page closes it first. Where it covers the page, as on a phone, the
// browser's Back only closes it. The second click of a double click never opens evidence, nor lands on whatever the opening
// panel has moved under the pointer.
const CLIENT = `${explorerClient}
{
const all = q => [...document.querySelectorAll(q)], tip = document.querySelector('.tip'), strip = document.querySelector('.strip');
const news = document.querySelector('[role=status]'), stores = all('[data-store]').map(() => ({ choice: 'open', later: false, list: 'all' }));
const evidence = document.querySelector('.evidence-panel');
let day = null, shown = Number(document.querySelector('[data-pick][aria-current=true]').dataset.pick), opening = false;
const paint = n => {
  const store = document.querySelector('[data-store="' + n + '"]'), { choice, later, list } = stores[n], state = later ? 'later' : choice;
  for (const part of all('[data-store="' + n + '"] [data-in],[data-pick="' + n + '"] [data-in]')) part.hidden = !part.dataset.in.split(' ').includes(state);
  for (const row of store.querySelectorAll('[data-group]')) row.hidden = 'in' in row.dataset && row.hidden || ![row.dataset.group, 'all'].includes(list);
  for (const button of store.querySelectorAll('.filters button')) button.setAttribute('aria-pressed', button.dataset.show === list);
  store.querySelector('.none').hidden = Boolean(store.querySelector('[data-group]:not([hidden])'));
  store.querySelector('.tall').hidden = !store.querySelector('.none').hidden;
  for (const button of store.querySelectorAll('.when button')) {
    const is = button.dataset.time === '1';
    button.setAttribute('aria-pressed', is === later);
    button.disabled = is && !store.dataset.opens.split(' ').includes(state);
  }
};
const seen = q => all('[data-store="' + shown + '"] ' + q).find(part => part.offsetParent);
const closeEvidence = () => { if (evidence.open) evidence.querySelector('[data-evidence=close]').click(); };
const openTab = name => {
  for (const tab of all('[data-store="' + shown + '"] [role=tab]')) { const is = tab.dataset.tab === name; tab.setAttribute('aria-selected', is); tab.tabIndex = is ? 0 : -1; }
  for (const panel of all('[data-store="' + shown + '"] [data-panel]')) panel.hidden = panel.dataset.panel !== name;
};
const openFrom = button => {
  const { investigation } = button.closest('[data-investigation]').dataset, about = button.closest('[data-about]'), lead = document.createElement('div');
  openEvidence({ investigationId: investigation, claimId: button.dataset.open, returnTo: button });
  lead.className = 'lead';
  lead.innerHTML = '<h2 tabindex="-1"></h2>';
  lead.firstChild.textContent = about.querySelector('[data-lead]').textContent;
  const standing = about.querySelector('.standing');
  if (standing) { lead.append(standing.cloneNode(true)); lead.lastChild.hidden = false; }
  evidence.querySelector('.evidence-body > div').prepend(lead);
  lead.firstChild.focus({ preventScroll: true });
  if (evidence.matches(':modal') && history.state !== 'evidence') history.pushState('evidence', '');
};
history.scrollRestoration = 'manual';
addEventListener('popstate', closeEvidence);
evidence.addEventListener('close', () => { if (!evidence.open && history.state === 'evidence') history.back(); });
document.addEventListener('click', e => {
  const opens = Boolean(e.target.closest('[data-open]'));
  if (e.detail > 1 && (opens || opening)) e.stopPropagation(); else opening = opens;
}, true);
document.addEventListener('click', e => {
  const button = e.target.closest('[data-pick],[data-go],[data-time],[data-tab],[data-show],[data-open]');
  // The second click of a double click would land on whatever the first one put there.
  if (!button || e.detail > 1) return;
  const { pick, go, time, tab, show } = button.dataset;
  if (button.dataset.open) return openFrom(button);
  if (evidence.open) { closeEvidence(); button.focus({ preventScroll: true }); }
  if (tab || show) {
    if (tab) openTab(tab);
    if (show) { stores[shown].list = show; paint(shown); }
    if (show) news.textContent = seen('.filters [aria-pressed=true]').innerText.replace(/\\s+/g, ' ') + (seen('.none') ? ': no orders' : ' orders');
    // Another part of the page can open a tab, and then the reader is taken to it.
    if (tab && button.getAttribute('role') !== 'tab') { const to = seen('[role=tab][aria-selected=true]'); to.focus({ preventScroll: true }); to.scrollIntoView(); }
    return;
  }
  if (pick) {
    shown = Number(pick);
    for (const store of all('[data-store]')) store.hidden = store.dataset.store !== pick;
    for (const other of all('[data-pick]')) other.setAttribute('aria-current', other === button);
  } else Object.assign(stores[shown], go ? { choice: go, later: false } : { later: time === '1' });
  paint(shown);
  say(null);
  // A pressed button that is gone hands the focus to the heading that took its place. One that stays has the change read out.
  const heading = button.offsetParent ? null : seen(go ? '.card h2' : 'h1');
  news.textContent = heading ? '' : document.querySelector('[data-store="' + shown + '"]').getAttribute('aria-label') + ': ' + seen('h1').textContent;
  heading?.focus({ preventScroll: !go });
  if (!go) scrollTo(0, 0);
});
const say = next => {
  day = next;
  tip.hidden = !day;
  if (!day) return;
  tip.textContent = day.dataset.says;
  const at = day.getBoundingClientRect(), left = at.left + (at.width - tip.offsetWidth) / 2, above = at.top - tip.offsetHeight - 6;
  tip.style.left = Math.max(8, Math.min(document.body.clientWidth - tip.offsetWidth - 8, left)) + 'px';
  tip.style.top = (above >= strip.getBoundingClientRect().bottom + 4 ? above : at.bottom + 30) + 'px';
};
document.addEventListener('pointerover', e => say(e.target.closest('.day')));
document.addEventListener('focusin', e => { if (!strip.contains(e.target)) strip.firstChild.open = false; say(e.target.closest('.day')); });
document.addEventListener('focusout', () => say(null));
document.addEventListener('scroll', () => say(day), { passive: true });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') say(null);
  if (e.target.getAttribute('role') !== 'tab') return;
  const own = [...e.target.parentElement.children], at = own.indexOf(e.target), next = { ArrowRight: own[(at + 1) % own.length], ArrowLeft: own.at(at - 1), Home: own[0], End: own.at(-1) }[e.key];
  if (!next) return;
  e.preventDefault();
  next.click();
  next.focus();
});
stores.forEach((_, n) => paint(n));
}`;

// `incidents` are the two stores', in the order of the list. One that is not a recording, or has no seven days before the alert
// or no prepared result and comparable follow-up to carry on from it, is refused. So is one whose rows would not subtract, and an
// approval that left an order out, as nothing here would say which money is still not counted, and a fix for an order that the
// orders tab could not list. `opens` is the store that shows first.
export const dashboardHtml = (incidents, opens = 0) => {
  if (incidents.length !== NAMES.length || !incidents.every(({ source, alert, took, history, proposal, branches }) => source.investigation.kind === 'recorded' && source.consequences.kind === 'simulated' && history
    && (took.paise === null ? !proposal && took.payments < history.days.at(-1).week_before.paid_orders : took.paise === alert.dip_revenue_paise + worth(stuckOf({ history })))
    && Object.values(branches).every(Boolean) && [undefined, 'all'].includes(branches.approve?.changed) && (proposal?.orders ?? []).every(({ id }) => history.orders.some(o => o.id === id))
    && ahead({ branches }).days && ahead({ branches }).windows.every(({ weeks }, _, all) => weeks.length && weeks.length === all[0].weeks.length))) {
    throw new Error('merchant dashboard: it needs two recorded incidents, each with its history and what follows each decision');
  }
  // A table in the evidence scrolls sideways in a narrow panel, so it takes the focus that the arrow keys need.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal: merchant dashboard</title><style>${EXPLORER_CSS}${DASHBOARD_STYLE}</style></head>
<body>${disclosure}
<div class="page"><div class="app"><nav aria-label="Stores"><p class="brand">CrossSignal</p>${incidents.map((incident, n) => pick(incident, n, opens)).join('')}</nav>
<main><noscript><p>This page needs JavaScript to decide, to look 48 hours later, to open the evidence and to show the other store.</p></noscript>
${incidents.map((incident, n) => storePage(incident, n, opens)).join('\n')}
<p class="credit">Built by mysticxrd. <a href="${REPO}">See the code</a></p></main></div></div>
${explorerHtml(incidents.map(({ evidence }, n) => ({ investigationId: investigation(n), evidence })), incidents[0].disclosure.store).replaceAll('<table>', '<table tabindex="0">')}
<p class="unseen" role="status"></p><div class="tip" aria-hidden="true" hidden></div>
<script type="module">${CLIENT}</script></body></html>
`;
};
