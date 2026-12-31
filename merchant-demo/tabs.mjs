// The four tabs under a store's figures: what the investigation found, what it checked, the orders, and what happened. The
// first two say the same whatever is decided. An order's group follows the decision and the time (incident.mjs works it out).
import { escapeHtml as h } from '../e1/view-html.mjs';
import { inr } from '../e1/notices.mjs';
import { UNFIXED, count, moment, on } from './words.mjs';

// The page's own name for a store's investigation, by which the evidence panel finds its evidence.
export const investigation = n => `store-${n}`;

// `data-lead` marks the words that lead the evidence once it is open, with their standing if they have one (dashboard.mjs).
const evidence = (claim, text, about) => `<button type="button" data-open="${h(claim)}" aria-label="${h(`${text}: ${about}`)}">${h(text)}</button>`;

// How certain a finding is says no more than its claim's label supports (e1/merchant-claims.mjs). Confirmed is about the
// record or report, never the cause of the drop. Unknown also holds what nobody checked, so it does not say checking failed.
const STANDING = { confirmed: 'Confirmed', likely: 'Likely', unknown: 'Unknown' };
const MEANS = { confirmed: 'A record or report shows it.', likely: 'No record confirms it.', unknown: 'No evidence settles it.' };
const isCause = f => f.claim === 'cause', standing = f => `${STANDING[f.standing]}${isCause(f) ? ' cause' : ''}`;
// The cause leads, and the rest are grouped by how certain they are. A group's heading says the standing of all it holds, so
// each finding's own is only for the evidence it opens.
const findings = ({ findings: all }) => {
  const cause = all.filter(isCause), rest = all.filter(f => !isCause(f)), also = s => cause.some(f => f.standing === s) ? `Also ${s}` : STANDING[s];
  const group = (is, name, list) => list.length ? `<section class="${is}"><div><h3>${name}</h3><p class="note">${MEANS[list[0].standing]}</p></div>
<ul role="list">${list.map(f => `<li data-about><p data-lead>${h(f.text)}</p><span class="standing" hidden>${standing(f)}</span>${f.claim ? evidence(f.claim, 'Evidence', f.text) : ''}</li>`).join('\n')}</ul></section>` : '';
  return group('cause', cause.length && standing(cause[0]), cause) + ['likely', 'confirmed', 'unknown'].map(s => group('said', also(s), rest.filter(f => f.standing === s))).join('');
};

// A check can rest on several claims, so each button says which: the figure as the evidence has it, the order, the day, or
// when a customer's message or a change to the website was made.
const COUNTED = { inr: n => n.replace('.00', ''), count: (n, unit) => `${n} ${n === '1' ? unit.slice(0, -1) : unit}`, not_delivered: n => `${n} undelivered message${n === '1' ? '' : 's'}`,
  delivered_first_try: n => `${n} delivered message${n === '1' ? '' : 's'}` };
const day = date => new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const claimName = ({ ref, text, working }, records) => {
  const [kind, id] = ref?.split(':') ?? [], from = records.find(r => r.id === ref), at = from?.observations.at(-1).fields.created_at;
  if (from?.kind === 'message') return `Message of ${day(at.slice(0, 10))}, ${at.slice(11, 16)}`;
  if (from?.kind === 'deploy') return `Change of ${day(at.slice(0, 10))}`;
  if (kind === 'order') return `Order ${id}`;
  if (kind === 'ga4') return `Visits on ${day(id)}`;
  const amount = working?.totals[0] && COUNTED[working.measure]?.(working.totals[0], working.unit);
  if (!amount) return ref ?? 'See the evidence';
  const moved = working.operation === 'change' && /(?:fell|rose) (?:less than )?[\d.]+%|held level/.exec(text)?.[0];
  return `${amount}${moved ? `, ${moved}` : working.periods[0].name === 'week_before' ? ' a week earlier' : ''}`;
};
const checks = ({ steps, evidence: { claims, records } }) => `<ol class="checks" role="list">${steps.map(s => `<li data-about><h3>${h(s.checked)}</h3><p class="muted">Why: ${h(s.why)}</p><p data-lead>${h(s.learned)}</p>
<p class="behind"><span>Evidence:</span> ${s.claims.map(id => evidence(id, claimName(claims.find(c => c.id === id), records), s.checked)).join(' ')}</p></li>`).join('\n')}</ol>`;

// What the store and Razorpay say of an order in each group. One the fix corrected is counted, and says since when.
const GROUPS = [['counted', 'Counted'], ['stuck', 'Stuck'], ['unpaid', 'Unpaid']];
const SAYS = { counted: ['counted', 'Paid and counted'], corrected: ['corrected', 'Counted since you approved'], stuck: ['uncounted', 'Paid, but not counted'], unpaid: ['', 'Not paid'] };
// The three moments an order's group can differ, each with the states that show it. A store with nothing to approve skips one.
const moments = ({ proposal }) => proposal ? [['alert', UNFIXED], ['fixed', 'approve'], ['later', 'later']] : [['alert', 'open'], ['later', 'later']];
// Something for each moment, said once for the moments that agree. Where all do, it names no state.
const over = (incident, what, draw) => {
  const said = new Map();
  for (const [at, states] of moments(incident)) { const now = what(at); if (now !== null) said.set(now, [...said.get(now) ?? [], states]); }
  return [...said].map(([now, states]) => draw(now, states.length === moments(incident).length ? '' : on(states.join(' ')))).join('');
};
const counted = (incident, is) => over(incident, at => incident.orders.filter(o => is(o.groups[at])).length, (n, shown) => `<small${shown}>${n}</small>`);
const row = (incident, o) => over(incident, at => o.groups[at] === 'counted' && o.groups.alert === 'stuck' ? 'corrected' : o.groups[at], (now, shown) => {
  const [colour, says] = SAYS[now];
  return `<tr data-group="${now === 'corrected' ? 'counted' : now}"${shown}><th scope="row">${o.id}</th><td>${moment(o.placed_at)}</td><td>${inr(o.paise)}</td><td>${colour && `<i class="${colour}"></i>`}${says}</td></tr>`;
});
const orders = incident => {
  const { orders: all } = incident, listed = all.filter(o => o.groups.alert).length, since = all.length - listed;
  const show = (group, name, is) => `<button type="button" data-show="${group}" aria-pressed="${group === 'all'}">${name} ${counted(incident, is)}</button>`;
  return `<div class="filters" role="group" aria-label="Which orders to list">${show('all', 'All', Boolean)}${GROUPS.map(([group, name]) => show(group, name, now => now === group)).join('')}</div>
<p class="note">The ${count(listed)} placed in the 24 hours before the alert.<span${on('later')}> ${since ? `Also the ${since} that got stuck after it. Later orders that did not get stuck are not listed.` : 'Later orders are not listed, because none got stuck.'}</span> Stuck means the customer paid, but your store does not count it.</p>
<p class="none" hidden>There are no orders in this group.</p>
<div class="scroll tall" tabindex="0" role="region" aria-label="Orders"><table><thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Amount</th><th scope="col">Records say</th></tr></thead>
<tbody>${all.map(o => row(incident, o)).join('\n')}</tbody></table></div>`;
};

// `activity` is the page's own list, because it says what the rest of the page does.
export const tabs = (incident, n, activity) => {
  const all = [['findings', 'Findings', `<small>${incident.findings.length}</small>`, findings(incident)], ['checks', 'Checks', `<small>${incident.steps.length}</small>`, checks(incident)],
    ['orders', 'Orders', counted(incident, Boolean), orders(incident)], ['activity', 'Activity', '', activity]];
  return `<section class="detail" aria-label="Details" data-investigation="${investigation(n)}"><h2 class="unseen">Details</h2><div role="tablist" aria-label="Details">${all.map(([id, name, size], i) => `<button type="button" role="tab" id="tab-${n}-${id}" data-tab="${id}" aria-controls="${id}-${n}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ''}>${name}${size && ` ${size}`}</button>`).join('')}</div>
${all.map(([id, , , body], i) => `<div class="panel" role="tabpanel" id="${id}-${n}" data-panel="${id}" aria-labelledby="tab-${n}-${id}"${i ? ' hidden' : ''}>${body}</div>`).join('\n')}</section>`;
};
