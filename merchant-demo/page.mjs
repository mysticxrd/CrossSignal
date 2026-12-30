// The merchant demo, one HTML page for each incident (/runs/merchant, then /runs/merchant/second). A page takes its
// incident from readIncident and works out nothing itself but its rounding: every figure, time and label is that incident's.
// A screen leads with its answer, in rounded figures, and folds what explains it. What would change a decision is never
// folded: the disclosure's one line, the limits of a fix, and the part of the drop that stays unexplained. An ending folds
// what went as it should and never what did not.
// The screens are all in the page and one shows at a time, so an incident asks the server for nothing more, and a
// refresh starts it again at the alert. With a page to itself, one incident's disclosure and evidence can never stand
// over the other's.
import { EXPLORER_CSS, explorerHtml } from '../e1/merchant-explorer.mjs';
import { escapeHtml as h } from '../e1/view-html.mjs';
import { inr, ist } from '../e1/notices.mjs';
import { WATCH } from '../e1/watch.mjs';
import explorerClient from './explorer-client.json' with { type: 'json' };
import { STYLE } from './style.mjs';

// How certain a finding is, in a label that needs no key and says no more than its claim's label supports
// (e1/merchant-claims.mjs). Confirmed is about the record or report, never the cause of the drop. Unknown also holds what
// nobody checked, so it does not say that checking failed.
const STANDING = {
  confirmed: '<strong>Confirmed</strong> by a record or report',
  likely: '<strong>Likely</strong>, but no record confirms it',
  unknown: '<strong>Unknown</strong>: no evidence settles this',
};

// The page's own name for the investigation it shows, which the evidence panel finds its evidence by.
const INVESTIGATION = 'incident';

// Changing screen moves to its top, where the disclosure is, and to its heading, so a keyboard or screen reader follows.
// The disclosure folds back to its one line, so the next screen starts at its answer.
// Each move is a step in the browser's history, so its own Back goes to the screen before. A refresh starts again: at the
// alert, whatever that history holds, and at the top. A screen the page no longer has is the alert too.
//
// The visitor's decision is one variable. Once made it stays until they start again, so approving twice is one approval.
// History outlives it, so a result screen shows only for the decision that stands, and otherwise the decision card does.
// The second half of a double-click (detail 2) can land on a button of the screen that has just arrived, so it neither
// decides nor moves the clock nor leaves a result nor follows the link to the next incident. Just after a screen arrives it
// does nothing at all, and its press leaves the focus on the heading. A second is longer than any system's double-click.
//
// The evidence panel (e1/merchant-explorer-client.mjs) is in the same script, and this part is a block because both name
// things alike. An evidence button only opens the panel: it is no step in the history and never reaches a decision. The
// panel belongs to the screen it was opened from, so it closes before another one shows. When it covers the page, as on a
// phone, the browser's Back only closes it. The second half of a double-click never opens evidence, nor lands on whatever
// the opening panel has moved under the pointer.
const CLIENT = `${explorerClient}
{
const screens = [...document.querySelectorAll('[data-screen]')];
const named = name => screens.find(screen => screen.dataset.screen === name);
let decided = '';
const closeEvidence = () => document.querySelector('.evidence-panel[open] [data-evidence=close]')?.click();
let arrived = 0;
const second = event => event.detail > 1 && performance.now() - arrived < 1000;
const show = name => {
  closeEvidence();
  document.querySelector('.strip details').open = false;
  let next = named(name) ?? screens[0];
  if ('result' in next.dataset && next.dataset.result !== decided) next = named('decision');
  for (const part of document.querySelectorAll('[data-when]')) part.hidden = part.dataset.when !== decided;
  for (const screen of screens) screen.hidden = screen !== next;
  next.querySelector('h1').focus({ preventScroll: true });
  arrived = performance.now();
  scrollTo(0, 0);
};
history.scrollRestoration = 'manual';
history.replaceState('alert', '');
addEventListener('popstate', event => {
  if (!document.querySelector('.evidence-panel:modal')) return show(event.state);
  closeEvidence();
  history.pushState(screens.find(screen => !screen.hidden).dataset.screen, '');
});
const move = name => {
  history.pushState(name, '');
  show(name);
};
let opening = false;
document.addEventListener('click', event => {
  const opens = Boolean(event.target.closest('[data-open]'));
  if (event.detail > 1 && event.target.closest('a') || second(event) && event.target.closest('summary')) event.preventDefault();
  if (event.detail > 1 && (opens || opening)) event.stopPropagation();
  else opening = opens;
}, true);
document.addEventListener('mousedown', event => { if (second(event)) event.preventDefault(); });
for (const button of document.querySelectorAll('[data-open]')) button.addEventListener('click', () =>
  openEvidence({ investigationId: '${INVESTIGATION}', claimId: button.dataset.open, returnTo: button }));
for (const button of document.querySelectorAll('[data-go], [data-decide]')) button.addEventListener('click', event => {
  const { go, decide } = button.dataset;
  if (second(event) || event.detail > 1 && (decide || go === 'later' || button.closest('[data-result]'))) return show(history.state);
  if (decide && decided) return;
  if (decide) decided = decide;
  if ('restart' in button.dataset) decided = '';
  move(decide ?? go);
});
}`;

const simulated = ({ approve, reject, monitor }) => monitor ? 'Beforehand, a simulator ran a copy of this store through the next 48 hours, with nothing changed.'
  : approve && reject ? 'Beforehand, a simulator carried out each decision on its own copy of this store, and your choice shows you the matching result.' : '';
// What is real, in one line above every screen, which opens to who did what. It says only what the incident's source supports.
// The rule for every recording is three runs; their reports (reports/merchant-demo/) show that neither incident's runs agreed.
// The last incident's account covers the one before it too, in words that are true only when both were made the same way.
const replayed = ({ source, branches }) => source.investigation.kind === 'recorded' && source.consequences.kind === 'simulated' && simulated(branches);
const disclosure = (incident, before) => {
  const { source: { investigation, consequences }, branches, disclosure: d } = incident, recorded = investigation.kind === 'recorded';
  if (before && !(replayed(before) && replayed(incident))) throw new Error('One account of two incidents needs both recorded, and what follows both simulated.');
  const [ai, code, simulation] = before ? [
    `The first incident was recorded ${h(before.source.investigation.recorded_on)}. In both incidents, an AI chose what to look up, explained the likely cause and decided what to recommend. No AI runs while you are here. Each incident was recorded three times and you see one of the three. They did not all end the same way. People worded the checks and findings you read.`,
    'In both incidents, ordinary code raises the alert, works out every figure, sorts the findings into Confirmed, Likely and Unknown, and judges whether revenue recovered.',
    'Both stores, their customers, their orders and their payments are made up. Beforehand, a simulator carried out each decision in the first incident on its own copy of that store. It also ran a copy of this store through the next 48 hours, with nothing changed.',
  ] : [
    recorded ? 'The AI chose what to look up, explained the likely cause and decided what to recommend. No AI runs while you are here. This is one of three recorded runs, and they did not all end the same way. People worded the checks and findings you read.' : '',
    `Ordinary code ${recorded ? 'raises the alert, works out every figure,' : 'checks that the figures agree with each other,'} sorts the findings into Confirmed, Likely and Unknown, and judges whether revenue recovered.`,
    `The store, its customers, its orders and its payments are made up. ${consequences.kind === 'simulated' && simulated(branches) || `${h(d.consequences)}.`}`,
  ];
  return `<section class="strip" aria-label="What is real"><details><summary>${h(d.short)} <span>What is real?</span></summary>
<dl>
<div><dt>AI</dt><dd>${h(d.investigation)} ${ai}</dd></div>
<div><dt>Code</dt><dd>${code}</dd></div>
<div><dt>Simulation</dt><dd>${simulation}</dd></div>
</dl></details></section>`;
};

// `detail` is markup: a time never breaks across two lines.
const figure = (name, amount, detail) => `<div><dt>${name}</dt><dd><b>${h(amount)}</b><span class="muted">${detail}</span></dd></div>`;
// The figure a screen leads with, to the rupee. The exact one is folded on the same screen, or on the answer's.
const rupees = paise => inr(Math.round(paise / 100) * 100 || paise);
const hours = ({ from, to }) => [from, to].map(at => `<span class="time">${h(ist(at))}</span>`).join(' to ');

// A screen in its three parts: what it says, the money drawn to scale, and what to do or open. The drawing sits between the
// words and the buttons on a phone, and beside both when there is room (style.mjs).
const layout = (say, stage, more) => `<div class="say">${say}</div>
<figure class="stage">${stage}</figure>
<div class="do">${more}</div>`;
const percent = (part, whole) => `${Math.min(100, Math.max(0, part * 100 / whole)).toFixed(2)}%`;
// The same 24 hours in two weeks, with what is missing left empty.
const columns = a => `<div class="columns">${[['A week earlier', a.comparison_revenue_paise], ['Last 24 hours', a.dip_revenue_paise]].map(([name, paise]) => `<div><div class="tower" aria-hidden="true">${paise < a.comparison_revenue_paise ? '<i class="missing" style="flex:1"></i>' : ''}<i class="counted" style="height:${percent(paise, a.comparison_revenue_paise)}"></i></div><p>${name}<b>${h(rupees(paise))}</b></p></div>`).join('')}</div>`;
// The orders as the shop's receipts, each as long as the order is worth. One the store now counts takes the colour of
// counted money, and a tick, which goes under a slip too short to hold it. Their amounts are in the fold: the investigation did not see what each payment was worth.
export const receipts = (orders, counted = []) => {
  const most = Math.max(...orders.map(o => o.paise), 1), wide = 56, step = 66, across = Math.max(orders.length, 5) * step - 10, tooth = wide / 8;
  const one = ({ id, paise }, i) => { const x = i * step, long = 460 * paise / most, now = counted.includes(id), inside = long > 120;
    const torn = `l${-tooth} ${-Math.min(7, long).toFixed(1)}l${-tooth} ${Math.min(7, long).toFixed(1)}`.repeat(4);
    return `<g${now ? ` class="now" style="--n:${i}"` : ''}><path d="M${x} 0h${wide}V${long.toFixed(1)}${torn}z"/>${long > 80 ? `<path class="lines" d="M${x + 10} ${(long - 62).toFixed(1)}h36m-36 14h24m-24 22h36"/>` : ''}${now ? `<path class="tick${inside ? '' : ' under'}" d="M${x + 15} ${(inside ? long - 92 : long + 26).toFixed(1)}l9 9l17 -19"/>` : ''}</g>`; };
  return `<svg class="receipts" viewBox="0 0 ${across} 472" preserveAspectRatio="xMinYMin meet" role="img" aria-label="${count(orders.length)}, each drawn as long as it is worth${counted.length ? `. Your store now counts ${counted.length} of them` : ''}.">${orders.map(one).join('')}</svg>`;
};
// Each day beside what is usual, and what customers paid in both days that the store does not count, all on one scale. The
// first day marks off what came from the orders the fix changed, which customers had paid before it. When the verdict is that
// the days cannot be compared, nothing is drawn as usual.
const versus = ({ usual_paise, below_pct }) => usual_paise === null ? 'nothing usual to compare with' : below_pct ? `${Math.abs(below_pct)}% ${below_pct > 0 ? 'below' : 'above'} usual` : below_pct === 0 ? 'the same as usual' : `usual is ${rupees(usual_paise)}`;
const NO_USUAL = ['sale_week', 'no_clean_baseline'];
// Where the word goes, in parts of the drawing's height: over the line, or inside the bar on the side with room for it.
const usualLabel = (usual, day) => { const room = 0.2, [at, where] = usual > day ? [usual, 'over'] : usual >= room ? [usual, 'in below'] : day - usual >= room ? [usual, 'in'] : [day, 'over'];
  return `<span class="${where}" style="bottom:${percent(at, 1)}">Usual</span>`; };
const aftermath = ({ applied, recovered_paise, revenue, newly_stuck: { orders, paise }, ...branch }) => {
  const windows = branch.windows.map(d => NO_USUAL.includes(revenue.reason) ? { ...d, usual_paise: null } : d);
  const most = Math.max(...windows.flatMap(d => [d.revenue_paise, d.usual_paise ?? 0]), paise, 1), high = amount => `style="height:${percent(amount, most)}"`, named = windows.findIndex(d => d.usual_paise);
  const days = windows.map((d, i) => `<div class="day" role="img" aria-label="${h(versus(d))}"><i class="counted" ${high(d.revenue_paise)}>${!i && recovered_paise ? `<i class="before" style="height:${percent(recovered_paise, d.revenue_paise)}"></i>` : ''}</i>${d.usual_paise ? `<i class="usual${d.usual_paise <= d.revenue_paise ? ' within' : ''}" ${high(d.usual_paise)}></i>${named === i ? usualLabel(d.usual_paise / most, d.revenue_paise / most) : ''}` : ''}</div>
<p><b>${h(rupees(d.revenue_paise))}</b> ${i ? 'Second day' : `First day${recovered_paise ? `, including the ${count(applied.length)}` : ''}`}</p>`);
  return `<div class="days">${days.join('')}${orders ? `<div class="day" aria-hidden="true"><i class="stuck" ${high(paise)}></i></div><p><b>${h(rupees(paise))}</b> Both days: paid, uncounted</p>` : ''}</div>`;
};

const alertScreen = a => `<section data-screen="alert">
${layout(`<h1 tabindex="-1">Your store’s revenue is down ${Math.round(a.gap_pct)}%</h1>
<p>You run this store. It took ${h(rupees(a.gap_paise))} less than in the same 24 hours a week earlier.</p>`, columns(a), `<button type="button" class="go" data-go="answer">Find out why</button>
<details><summary>See the exact figures</summary>
<dl class="figures">
${figure('Last 24 hours', inr(a.dip_revenue_paise), hours(a.dip_window))}
${figure('Same hours a week earlier', inr(a.comparison_revenue_paise), hours(a.comparison_window))}
${figure('Difference', `${inr(a.gap_paise)} less`, `${h(a.gap_pct)}% down. The alert is raised at ${h(a.threshold_pct)}%.`)}
</dl></details>`)}</section>`;

const go = (to, text, main) => `<button type="button"${main ? ' class="go"' : ''} data-go="${to}">${text}</button>`;
const evidence = (claim, text, about = '') => `<button type="button" data-open="${h(claim)}"${about && ` aria-label="${h(`${text}: ${about}`)}"`}>${h(text)}</button>`;

// A step can rest on several claims, so each button says which: the figure as the evidence has it, the order, the day,
// or when a customer's message or a change to the website was made.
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

// The parts of the drop, in the bar's order, without one that is nothing. The orders can be worth more than the drop, and a
// stuck order may have no fix proposed, so each part says only what it covers.
const gapParts = ({ explained_paise, untimed_paise, unexplained_paise }) => [
  { part: 'explained', name: 'Explained', paise: explained_paise, standing: 'confirmed', covers: 'Paid during the drop, but your store missed it.' },
  { part: 'untimed', name: 'Cannot be placed', paise: untimed_paise, standing: 'unknown', covers: 'Also paid, but nothing shows whether it was during the drop.' },
  { part: 'unexplained', name: 'Unexplained', paise: unexplained_paise, standing: 'unknown' },
].filter(({ paise }) => paise > 0);
// A part's share of the drop, to a whole percent. A part is never rounded away to nothing, nor up to all of it.
const share = (paise, whole) => paise === whole ? 'All' : `About ${Math.min(99, Math.max(1, Math.round(paise * 100 / whole)))}%`;
const certainty = standing => `<span class="standing">${STANDING[standing]}</span>`;

// What was found, folded by how certain it is, so the closed folds already say that much. The likely cause stands apart from
// any other problem the investigation raised. A finding never appears without its own label, or without the evidence behind
// it when there is any.
const FOLDS = [
  ['Confirmed findings', f => f.standing === 'confirmed'],
  ['Likely cause', f => f.standing === 'likely' && f.claim === 'cause'],
  ['Other likely problems', f => f.standing === 'likely' && f.claim !== 'cause'],
  ['Still unknown', f => f.standing === 'unknown'],
];
const fold = (name, body) => `<details><summary>${name}</summary>\n${body}</details>`;
const foundFold = (name, own) => own.length ? fold(name, `<ul class="found" role="list">${own.map(f => `<li>${h(f.text)}<br>${certainty(f.standing)}${f.claim ? evidence(f.claim, 'See the evidence', f.text) : ''}</li>`).join('\n')}</ul>`) : '';

// Each check opens on its own, in the past tense: it already happened, and nothing here is running.
const checkFold = (s, { claims, records }) => fold(h(s.checked), `<p class="muted">Why: ${h(s.why)}</p><p>${h(s.learned)}</p>
<p>Evidence: ${s.claims.map(id => evidence(id, claimName(claims.find(c => c.id === id), records))).join('')}</p>`);

// How much of the drop is explained, as a bar that the amounts under it say again in words. A part that cannot be placed
// might explain more, so the headline then claims only what is certain.
const answerScreen = ({ alert: { gap_paise }, gap, findings, steps, proposal, evidence }) => {
  const parts = gapParts(gap), of = paise => share(paise, gap_paise);
  return `<section data-screen="answer" hidden>
${layout(`<h1 tabindex="-1">${gap.explained_paise ? of(gap.explained_paise) : 'None'} of the drop is explained${gap.untimed_paise ? ' for certain' : ''}</h1>`, `<div class="gap"><div class="bar" role="img" aria-label="${parts.map(({ name, paise }) => `${name}: ${of(paise).toLowerCase()}`).join('. ')}.">${parts.map(({ part, paise }) => `<i class="${part}" style="flex:${paise}"></i>`).join('')}</div>
<dl class="parts">
${parts.map(({ part, name, paise, standing, covers }) => `<div style="flex:${paise} 1 0"><dt><i class="key ${part}"></i>${name}</dt><dd><b>${h(rupees(paise))}</b></dd>${covers ? `<dd>${covers}</dd>` : ''}<dd>${certainty(standing)}</dd></div>`).join('\n')}
</dl></div>`, `${go('decision', proposal ? 'See the proposed fix' : 'See the recommendation', true)}
${FOLDS.map(([name, belongs]) => foundFold(name, findings.filter(belongs))).filter(Boolean).join('\n')}
${fold(`See the ${steps.length === 1 ? 'one check' : `${steps.length} checks`}`, `<ul class="checks" role="list">${steps.map(s => `<li>${checkFold(s, evidence)}</li>`).join('\n')}</ul>`)}
${fold('See the exact figures', `<p>Your store took ${h(inr(gap_paise))} less than a week earlier.</p>
<dl class="figures">${parts.map(({ name, paise }) => figure(name, inr(paise), '')).join('\n')}</dl>`)}
<div class="ways">${go('alert', 'Back')}</div>`)}</section>`;
};

const count = n => `${n} order${n === 1 ? '' : 's'}`;
const ACTION = { mark_orders_paid: ({ orders }) => `mark ${count(orders.length)} as paid`, repair_connection: () => 'repair the connection to Razorpay' };
const asked = proposal => proposal.actions.map(action => ACTION[action](proposal)).join(' and ').replace(/^./, first => first.toUpperCase());

// What the fix leaves out, whenever that is less than a reader would assume. Each one could change the decision, so none is
// ever folded away.
const limitList = (limits, label = '') => limits.some(Boolean) ? `<ul class="limits" role="list"${label && ` aria-label="${label}"`}>${limits.filter(Boolean).map(([limit, detail]) => `<li><b>${h(limit)}</b>${detail ? `<span class="muted">${h(detail)}</span>` : ''}</li>`).join('\n')}</ul>` : '';
const limits = ({ matched_by, leaves_connection, recoverable_paise }, { explained_paise, untimed_paise, unexplained_paise }) => [
  leaves_connection && ['More orders could get stuck', 'The connection to Razorpay is not repaired.'],
  untimed_paise + unexplained_paise > 0 && ['It does not prove the drop is solved', [unexplained_paise > 0 && `${rupees(unexplained_paise)} stays unexplained.`,
    untimed_paise > 0 && `${rupees(untimed_paise)} cannot be placed: nothing shows whether it was paid during the drop.`].filter(Boolean).join(' ')],
  recoverable_paise > explained_paise && [`${explained_paise ? `Only ${rupees(explained_paise)}` : 'None'} of the ${rupees(recoverable_paise)} is known to explain the drop`],
  matched_by === 'report' && ['The proof is a report', 'The payment records were not opened.'],
];

const worth = orders => orders.reduce((sum, o) => sum + o.paise, 0);
const them = orders => orders.length === 1 ? 'it' : 'them';
// The orders one by one with their exact worth. `state` tells them from other orders on the same screen.
const orderFold = (orders, state = '', more = '') => orders.length ? fold(`See the ${count(orders.length)}${state}`, `<ul>${orders.map(o => `<li>Order ${o.id}: ${h(inr(o.paise))}</li>`).join('\n')}</ul>
<p>Together, ${h(inr(worth(orders)))}.${more}</p>`) : '';
const restart = '<button type="button" data-go="alert" data-restart>Start again</button>';

// A choice can be made only when what follows it was prepared. Once made, the card says which it was instead.
const CHOICES = [['approve', 'Approve'], ['reject', 'Reject']];
const DECIDED = { approve: 'approved', reject: 'rejected' };
const choices = branches => {
  const missing = CHOICES.filter(([name]) => !branches[name]).map(([, text]) => text);
  return `<div data-when="">${CHOICES.map(([name, text]) => `<button type="button" data-decide="${name}"${branches[name] ? '' : ' disabled aria-describedby="unavailable"'}${name === 'approve' ? ' class="go"' : ''}>${text}</button>`).join('')}
${missing.length ? `<p id="unavailable" class="muted">Not available yet: ${missing.join(' and ')}. What would follow has not been prepared.</p>` : ''}</div>
${CHOICES.filter(([name]) => branches[name]).map(([name]) => `<div data-when="${name}" hidden><p>You ${DECIDED[name]} this fix. To choose differently, start again.</p>
${go(name, 'See what happened', true)}${restart}</div>`).join('\n')}`;
};

// With no change recommended, the visitor has nothing to decide: the one way on is to watch what happens.
const decisionScreen = ({ alert, proposal, gap, branches }) => `<section data-screen="decision" hidden>
${proposal ? layout(`<h1 tabindex="-1">${asked(proposal)}?</h1>
<p>Customers have already paid ${h(rupees(proposal.recoverable_paise))} for ${them(proposal.orders)}. Nobody is charged again.</p>`, receipts(proposal.orders), `${limitList(limits(proposal, gap), 'Before you decide')}
${orderFold(proposal.orders, '', proposal.matched_by === 'report' ? ' The report’s count and total match these orders exactly. The investigation did not see what each payment was worth.' : '')}
${choices(branches)}
<div class="ways">${go('answer', 'Back')}</div>`) : layout(`<h1 tabindex="-1">Change nothing and keep watching</h1>
<p>The investigation found nothing to repair in your store.</p>`, columns(alert), `${limitList([[`${rupees(gap.unexplained_paise)} of the drop stays unexplained`, 'No record proves what caused it.']])}${branches.monitor ? '' : '\n<p>What happens next has not been prepared yet.</p>'}
${branches.monitor ? `<div class="ways">${go('later', 'Move the clock 48 hours forward', true)}</div>` : ''}<div class="ways">${go('answer', 'Back')}</div>`)}</section>`;

// What a fix left undone. Whatever failed is said at once, and what worked is only in the headline or a fold.
const stillUnpaid = (orders, detail) => orders.length > 0 && [`${count(orders.length)} worth ${rupees(worth(orders))} ${orders.length === 1 ? 'is' : 'are'} still marked as unpaid in your store`, detail];
const unrepaired = ({ actions, leaves_connection }, { connection_repaired }) => leaves_connection ? ['The connection to Razorpay is still not repaired', 'This fix left it out.']
  : actions.includes('repair_connection') && !connection_repaired && ['The connection to Razorpay was not repaired', 'That part of the fix failed.'];
const REPAIRED = 'The connection to Razorpay was repaired.';
const split = ({ orders }, { applied }) => [true, false].map(changed => orders.filter(o => applied.includes(o.id) === changed));

// What the fix changed, from the orders the branch says really changed. It never says the revenue came back: that is the
// follow-up's question (laterScreen).
const approvedScreen = (proposal, branch) => {
  const { orders } = proposal, [paid, unpaid] = split(proposal, branch);
  return [`<h1 tabindex="-1">${{ all: `${count(paid.length)} ${paid.length === 1 ? 'is' : 'are'} now marked as paid`, some: `Only ${paid.length} of ${count(orders.length)} ${paid.length === 1 ? 'was' : 'were'} marked as paid`, none: 'The fix did not change any order' }[branch.changed]}</h1>
${paid.length ? `<p>Your store now counts ${h(rupees(worth(paid)))} that customers had already paid.</p>` : ''}
${branch.connection_repaired ? `<p>${REPAIRED}</p>` : ''}`, receipts(orders, branch.applied), `${limitList([stillUnpaid(unpaid, `Customers have already paid for ${them(unpaid)}.`), unrepaired(proposal, branch), paid.length > 0 && ['This does not mean that your store’s revenue is back']])}
<div class="ways">${go('later', 'Move the clock 48 hours forward', true)}</div>
${orderFold(paid, unpaid.length ? ' marked as paid' : '')}
${orderFold(unpaid, paid.length ? ' still marked as unpaid' : '')}`];
};
const rejectedScreen = ({ orders }) => [`<h1 tabindex="-1">You rejected the fix, so nothing was changed</h1>
<p>This incident is closed.</p>`, receipts(orders), `${limitList([stillUnpaid(orders, `Customers have already paid for ${them(orders)}.`)])}
${orderFold(orders)}`];

// 48 hours later, one headline answers both questions: whether revenue recovered, which is the watch's verdict
// (e1/watch.mjs) in words, and whether orders got stuck. Revenue can be back while orders keep getting stuck, so neither
// answer hides the other. They are joined by "but" when only one is good news, and the comma keeps a doubt about revenue off
// the orders. The rule behind the verdict, each day and the exact figures are folded.
const UNCLEAR = 'it is unclear if revenue is back';
const RECOVERED = {
  resolved: ['revenue is back', `Revenue counts as back when neither day is more than ${WATCH.resolved_below_pct}% below usual.`],
  reopened: ['revenue is still down', `Revenue counts as still down when the second day is at least ${WATCH.reopened_below_pct}% below usual.`],
  between_thresholds: [UNCLEAR, `Revenue counts as back when neither day is more than ${WATCH.resolved_below_pct}% below usual, and as still down when the second day is at least ${WATCH.reopened_below_pct}% below. Neither is true here.`],
  sale_week: [UNCLEAR, 'A sale was running, so these days cannot be compared with ordinary ones. A sale can hide a problem that is still there.'],
  no_clean_baseline: [UNCLEAR, `There are fewer than ${WATCH.min_weeks} ordinary earlier weeks to compare with, so nobody can say what is usual.`],
};
const beside = ({ usual_paise, below_pct, weeks }) => usual_paise === null ? 'There is no ordinary earlier week to compare with.'
  : `${below_pct ? `${Math.abs(below_pct)}% ${below_pct > 0 ? 'below' : 'above'}` : below_pct === 0 ? 'The same as' : 'Against'} the usual ${h(inr(usual_paise))}, which is ${weeks.length === 1 ? 'one earlier week' : `the average of ${weeks.length} earlier weeks`}.`;
const laterScreen = ({ proposal, findings }, branch) => {
  const { applied, recovered_paise, connection_repaired, newly_stuck: { orders, paise }, windows, revenue: { fixed, reason } } = branch;
  const [answer, rule] = RECOVERED[reason ?? fixed], back = fixed === 'resolved', unpaid = proposal ? split(proposal, branch)[1] : [];
  const unknown = findings.filter(f => !proposal && f.standing === 'unknown');
  return [`<h1 tabindex="-1">After 48 hours, ${answer}, ${back === !orders ? 'and' : 'but'} ${orders || 'no'}${proposal ? ' more' : ''} order${orders === 1 ? '' : 's'} got stuck</h1>`, aftermath(branch), `${limitList(proposal ? [stillUnpaid(unpaid, `The fix did not change ${them(unpaid)}.`), unrepaired(proposal, branch), back && ['Nothing shows that the fix is why revenue is back']]
    : back ? [['Nothing shows that the drop’s cause has gone', 'Nothing in your store was changed.']] : [['Nothing in your store was changed']])}
${orderFold(unpaid, ' still marked as unpaid')}
${fold('See how this was worked out', `<p>${rule}</p>
<dl class="figures">
${windows.map((w, i) => figure(i ? 'Second day' : 'First day', inr(w.revenue_paise), `${beside(w)} ${hours(w)}.`)).join('\n')}
</dl>
${recovered_paise ? `<p>The first day includes ${h(inr(recovered_paise))} from the ${count(applied.length)} marked as paid. Customers had paid that before the fix.</p>` : ''}
${connection_repaired ? `<p>${REPAIRED}</p>` : ''}
<p>${orders ? `Not in either day: ${h(inr(paise))} for the ${count(orders)} that got stuck.` : 'No paid order was left pending in these 48 hours.'}</p>`)}
${unknown.length ? fold('Still unknown', `<p>These 48 hours covered only orders and revenue. They do not answer:</p>
<ul>${unknown.map(f => `<li>${h(f.text)}</li>`).join('\n')}</ul>`) : ''}`];
};

// Once an incident is finished, and not before, the page offers the next one, when it has one. That is another store's,
// because the first can end with its connection broken and orders stuck.
const offer = next => next ? `
<div data-next><h2>Revenue has dropped at a different store</h2>
<a class="go" href="${h(next)}">See the second incident</a></div>` : '';

// The last incident ends with what the two show together. A visitor may have rejected the first one's fix, or never opened
// it, and this page cannot know, so it tells what was found there and not what the visitor did. The figures are that incident's.
const closing = before => {
  if (!before) return '';
  const { proposal: { orders, recoverable_paise }, gap: { unexplained_paise } } = before.incident;
  return fold('What the two incidents show', `<ul><li>In the first incident, at a different store, there was something to correct: ${count(orders.length)} worth ${h(inr(recoverable_paise))}, paid by customers but not counted by the store. Correcting them would still leave ${h(inr(unexplained_paise))} of the drop unexplained.</li>
<li>In this one, the investigation found nothing to repair, so it recommended changing nothing.</li></ul>
<p>Correcting orders does not prove that a revenue drop is solved. A drop does not prove that something in the store is broken.</p>`);
};
// The end of the whole demo: the way back to the first incident, who built this, and the code.
const REPO = 'https://github.com/mysticxrd/CrossSignal';
const credit = before => before ? `
<div data-next><a href="${h(before.href)}">Go to the first incident</a>
<p>Built by mysticxrd. <a href="${REPO}">See the code</a></p></div>` : '';

// A decision leads to its own prepared branch. One with no branch has no screen to reach. With nothing to decide, the
// follow-up stands for no decision, and an empty data-result keeps the guard against a double-click.
const RESULT = { approve: approvedScreen, reject: rejectedScreen };
const ending = ([say, stage, more], after) => layout(say, stage, `${more}${after}`);
const resultScreens = ({ proposal, findings, branches }, next, before) => branches.monitor ? `<section data-screen="later" hidden data-result="">
${ending(laterScreen({ proposal, findings }, branches.monitor), `${closing(before)}
<div class="ways">${go('decision', 'Back')}${restart}</div>${offer(next)}${credit(before)}`)}</section>` : CHOICES.filter(([name]) => branches[name]).map(([name]) => `<section data-screen="${name}" hidden data-result="${name}">
${ending(RESULT[name](proposal, branches[name]), `
<div class="ways">${go('decision', 'Back')}${restart}</div>${name === 'reject' ? offer(next) : ''}`)}</section>${name === 'approve' ? `
<section data-screen="later" hidden data-result="approve">
${ending(laterScreen({ proposal, findings }, branches.approve), `
<div class="ways">${go('approve', 'Back')}${restart}</div>${offer(next)}`)}</section>` : ''}`).join('\n');

// `next` is the address of the incident offered after this one. `before` is the incident before the last one, and its address.
export const demoHtml = (incident, { next, before } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal demo: your store’s revenue is down ${Math.round(incident.alert.gap_pct)}%</title><style>${EXPLORER_CSS}${STYLE}</style></head>
<body><main>
${disclosure(incident, before?.incident)}
<noscript><p>This demonstration needs JavaScript to move past the alert.</p></noscript>
${alertScreen(incident.alert)}
${answerScreen(incident)}
${decisionScreen(incident)}
${resultScreens(incident, next, before)}
</main>
${explorerHtml([{ investigationId: INVESTIGATION, evidence: incident.evidence }], incident.disclosure.store)}
<script type="module">${CLIENT}</script></body></html>
`;
