// The merchant demo, one HTML page for each incident (/runs/merchant, then /runs/merchant/second). A page takes its
// incident from readIncident and works out nothing itself but its rounding: every figure, time and label is that incident's.
// A screen leads with its answer, in rounded figures, and folds what explains it. What would change a decision is never
// folded: the disclosure's one line, the limits of a fix, and the part of the drop that stays unexplained.
// The screens are all in the page and one shows at a time, so an incident asks the server for nothing more, and a
// refresh starts it again at the alert. With a page to itself, one incident's disclosure and evidence can never stand
// over the other's.
import { EXPLORER_CSS, explorerHtml } from '../e1/merchant-explorer.mjs';
import { CSS, escapeHtml as h } from '../e1/view-html.mjs';
import { inr, ist } from '../e1/notices.mjs';
import { WATCH } from '../e1/watch.mjs';
import explorerClient from './explorer-client.json' with { type: 'json' };

// How certain a finding is, in a label that needs no key and says no more than its claim's label supports
// (e1/merchant-claims.mjs). Confirmed is about the record or report, never the cause of the drop. Unknown also holds what
// nobody checked, so it does not say that checking failed.
const STANDING = {
  confirmed: '<strong>Confirmed</strong> by a record or report',
  likely: '<strong>Likely</strong>, but no record confirms it',
  unknown: '<strong>Unknown</strong>: no evidence settles this',
};

const PAGE_CSS = `
main{max-width:560px}section{padding:16px 20px}
.strip{background:none;border:0;padding:0 20px;margin:0}.strip summary{font-weight:400}.strip span{text-decoration:underline;white-space:nowrap}.strip details,.strip dl{margin:0}.strip dt{font-weight:600}.strip dd{margin:0 0 10px}
h1{font-size:28px;line-height:1.2;margin:4px 0 8px}h1:focus{outline:none}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:16px 0}
.figures dt{font-weight:600}.figures dd{margin:0}.figures b{display:block;font-size:26px}.time{white-space:nowrap}
.split{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}
.standing{margin-right:12px;font-size:13px;color:var(--muted)}.found{list-style:none;padding:0}.found li{margin:0 0 12px}.found [data-open]{margin:0}
.bar{display:flex;gap:2px;height:16px;margin:16px 0 4px}.bar i{min-width:4px}.key{display:inline-block;width:12px;height:12px;margin-right:8px}
.bar i,.key{border:1px solid var(--ink);border-radius:4px}.explained{background:var(--ink)}.untimed{background:repeating-linear-gradient(45deg,var(--ink) 0 2px,transparent 2px 6px)}.bar .unexplained,.key.unexplained{border-style:dashed}
.parts{margin:0}.parts div{display:grid;grid-template-columns:1fr auto;gap:0 12px;padding:10px 0}.parts div+div{border-top:1px solid var(--line)}.parts dt,.parts b{font-size:18px;font-weight:600}.parts dd{margin:0}.parts dd+dd{grid-column:1/-1}
[data-screen=answer] details{margin:0;border-top:1px solid var(--line)}[data-screen=answer] .go{margin:8px 0 20px}[data-screen=answer] details :is(ul,dl){margin:0 0 12px}.checks{list-style:none;padding-left:16px}.checks summary{font-weight:400}
details{margin:12px 0 0}summary{min-height:44px;padding:10px 0;cursor:pointer;font-weight:600}details .figures b{font-size:18px}.answer{font-size:18px;font-weight:600;margin:4px 0}[data-result] h2,[data-when] p{margin-top:20px}
button{min-height:44px;cursor:pointer}button:disabled{color:var(--muted);border-style:dashed;cursor:not-allowed}.go,[data-decide]{display:block;width:100%;margin-right:0}.go:not(:disabled){background:var(--ink);color:var(--card);font-weight:600}
.limits{list-style:none;padding:0;margin:16px 0 0}.limits li{border-top:1px solid var(--line);margin:0;padding:10px 0}.limits b,.limits span{display:block}
[data-open],[data-go]:not(.go){margin:0 16px 0 0;padding:0;border:0;background:none;text-align:left;text-decoration:underline}
[data-next] h2{margin-top:24px}[data-next] a{display:inline-flex;align-items:center;min-height:44px;color:inherit}
:focus-visible{outline:3px solid #bd5d12;outline-offset:2px}
`;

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
// decides nor moves the clock nor leaves a result nor follows the link to the next incident, and the heading keeps the focus.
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
const show = name => {
  closeEvidence();
  document.querySelector('.strip details').open = false;
  let next = named(name) ?? screens[0];
  if ('result' in next.dataset && next.dataset.result !== decided) next = named('decision');
  for (const part of document.querySelectorAll('[data-when]')) part.hidden = part.dataset.when !== decided;
  for (const screen of screens) screen.hidden = screen !== next;
  next.querySelector('h1').focus({ preventScroll: true });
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
  if (event.detail > 1 && event.target.closest('a')) event.preventDefault();
  if (event.detail > 1 && (opens || opening)) event.stopPropagation();
  else opening = opens;
}, true);
for (const button of document.querySelectorAll('[data-open]')) button.addEventListener('click', () =>
  openEvidence({ investigationId: '${INVESTIGATION}', claimId: button.dataset.open, returnTo: button }));
for (const button of document.querySelectorAll('[data-go], [data-decide]')) button.addEventListener('click', event => {
  const { go, decide } = button.dataset;
  if (event.detail > 1 && (decide || go === 'later' || button.closest('[data-result]'))) return show(history.state);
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
<dt>AI</dt><dd>${h(d.investigation)} ${ai}</dd>
<dt>Code</dt><dd>${code}</dd>
<dt>Simulation</dt><dd>${simulation}</dd>
</dl></details></section>`;
};

// `detail` is markup: a time never breaks across two lines.
const figure = (name, amount, detail) => `<div><dt>${name}</dt><dd><b>${h(amount)}</b><span class="muted">${detail}</span></dd></div>`;
// The figure a screen leads with, to the rupee. The exact one is folded on the same screen, or on the answer's.
const rupees = paise => inr(Math.round(paise / 100) * 100 || paise);
const hours = ({ from, to }) => [from, to].map(at => `<span class="time">${h(ist(at))}</span>`).join(' to ');

const alertScreen = a => `<section data-screen="alert">
<h1 tabindex="-1">Your store’s revenue is down ${Math.round(a.gap_pct)}%</h1>
<p>You run this store. It took ${h(rupees(a.gap_paise))} less than in the same 24 hours a week earlier.</p>
<button type="button" class="go" data-go="answer">Find out why</button>
<details><summary>See the exact figures</summary>
<dl class="figures">
${figure('Last 24 hours', inr(a.dip_revenue_paise), hours(a.dip_window))}
${figure('Same hours a week earlier', inr(a.comparison_revenue_paise), hours(a.comparison_window))}
${figure('Difference', `${inr(a.gap_paise)} less`, `${h(a.gap_pct)}% down. The alert is raised at ${h(a.threshold_pct)}%.`)}
</dl></details></section>`;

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
<h1 tabindex="-1">${gap.explained_paise ? of(gap.explained_paise) : 'None'} of the drop is explained${gap.untimed_paise ? ' for certain' : ''}</h1>
<div class="bar" role="img" aria-label="${parts.map(({ name, paise }) => `${name}: ${of(paise).toLowerCase()}`).join('. ')}.">${parts.map(({ part, paise }) => `<i class="${part}" style="flex:${paise}"></i>`).join('')}</div>
<dl class="parts">
${parts.map(({ part, name, paise, standing, covers }) => `<div><dt><i class="key ${part}"></i>${name}</dt><dd><b>${h(rupees(paise))}</b></dd>${covers ? `<dd>${covers}</dd>` : ''}<dd>${certainty(standing)}</dd></div>`).join('\n')}
</dl>
${go('decision', proposal ? 'See the proposed fix' : 'See the recommendation', true)}
${FOLDS.map(([name, belongs]) => foundFold(name, findings.filter(belongs))).filter(Boolean).join('\n')}
${fold(`See the ${steps.length === 1 ? 'one check' : `${steps.length} checks`}`, `<ul class="checks" role="list">${steps.map(s => `<li>${checkFold(s, evidence)}</li>`).join('\n')}</ul>`)}
${fold('See the exact figures', `<p>Your store took ${h(inr(gap_paise))} less than a week earlier.</p>
<dl class="figures split">${parts.map(({ name, paise }) => figure(name, inr(paise), '')).join('\n')}</dl>`)}
${go('alert', 'Back to the alert')}</section>`;
};

const count = n => `${n} order${n === 1 ? '' : 's'}`;
const ACTION = { mark_orders_paid: ({ orders }) => `mark ${count(orders.length)} as paid`, repair_connection: () => 'repair the connection to Razorpay' };
const asked = proposal => proposal.actions.map(action => ACTION[action](proposal)).join(' and ').replace(/^./, first => first.toUpperCase());

// What the fix leaves out, whenever that is less than a reader would assume. Each one could change the decision, so none is
// ever folded away.
const limitList = (limits, label = '') => `<ul class="limits" role="list"${label && ` aria-label="${label}"`}>${limits.filter(Boolean).map(([limit, detail]) => `<li><b>${h(limit)}</b>${detail ? `<span class="muted">${h(detail)}</span>` : ''}</li>`).join('\n')}</ul>`;
const limits = ({ matched_by, leaves_connection, recoverable_paise }, { explained_paise, untimed_paise, unexplained_paise }) => [
  leaves_connection && ['More orders could get stuck', 'The connection to Razorpay is not repaired.'],
  untimed_paise + unexplained_paise > 0 && ['It does not prove the drop is solved', [unexplained_paise > 0 && `${rupees(unexplained_paise)} stays unexplained.`,
    untimed_paise > 0 && `${rupees(untimed_paise)} cannot be placed: nothing shows whether it was paid during the drop.`].filter(Boolean).join(' ')],
  recoverable_paise > explained_paise && [`${explained_paise ? `Only ${rupees(explained_paise)}` : 'None'} of the ${rupees(recoverable_paise)} is known to explain the drop`],
  matched_by === 'report' && ['The proof is a report', 'The payment records were not opened.'],
];

const orderList = orders => `<ul>${orders.map(o => `<li>Order ${o.id}: ${h(inr(o.paise))}</li>`).join('\n')}</ul>`;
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
const decisionScreen = ({ proposal, gap, branches }) => `<section data-screen="decision" hidden>
${proposal ? `<h1 tabindex="-1">${asked(proposal)}?</h1>
<p>Customers have already paid ${h(rupees(proposal.recoverable_paise))} for ${proposal.orders.length === 1 ? 'it' : 'them'}. Nobody is charged again.</p>
${limitList(limits(proposal, gap), 'Before you decide')}
<details><summary>See the ${count(proposal.orders.length)}</summary>
${orderList(proposal.orders)}
<p>Together, ${h(inr(proposal.recoverable_paise))}.${proposal.matched_by === 'report' ? ' The report’s count and total match these orders exactly. The investigation did not see what each payment was worth.' : ''}</p></details>
${choices(branches)}` : `<h1 tabindex="-1">Change nothing and keep watching</h1>
<p>The investigation found nothing to repair in your store. Check your orders and revenue over the next 48 hours.</p>
${limitList([[`${rupees(gap.unexplained_paise)} of the drop stays unexplained`, 'No record proves what caused it.']])}${branches.monitor ? '' : '\n<p>What happens in those 48 hours has not been prepared yet.</p>'}`}
<div>${branches.monitor ? go('later', 'Move the clock 48 hours forward', true) : ''}${go('answer', 'Back to the answer')}</div></section>`;

// What became of a repair that was part of the fix, as the branch found it.
const repair = ({ actions }, { connection_repaired }) => actions.includes('repair_connection')
  ? `<p>The connection that Razorpay’s messages use was ${connection_repaired ? '' : 'not '}repaired.</p>` : '';

// What the fix changed, order by order, from the orders the branch says really changed. It never says the revenue came back:
// that is the follow-up's question (laterScreen).
const approvedScreen = (proposal, branch) => {
  const { orders } = proposal, { applied, changed, recovered_paise } = branch;
  const paid = orders.filter(o => applied.includes(o.id)), unpaid = orders.filter(o => !applied.includes(o.id));
  const total = orders.reduce((sum, o) => sum + o.paise, 0);
  return `<h1 tabindex="-1">${{ all: `${count(paid.length)} ${paid.length === 1 ? 'is' : 'are'} now marked as paid`, some: `Only ${paid.length} of ${count(orders.length)} ${paid.length === 1 ? 'was' : 'were'} marked as paid`, none: 'The fix did not change any order' }[changed]}</h1>
<p>You approved the fix, and it was carried out once in the simulated store.</p>
<dl class="figures split">
${figure('Recovered', inr(recovered_paise), paid.length ? 'Customers had already paid this. Your store now counts it.' : 'No order was marked as paid.')}
${unpaid.length ? figure('Not recovered', inr(total - recovered_paise), `${count(unpaid.length)} did not change and ${unpaid.length === 1 ? 'is' : 'are'} still unpaid in your store.`) : ''}
</dl>
${repair(proposal, branch)}
${unpaid.length ? `<h2>Not changed</h2>\n${orderList(unpaid)}` : ''}
${paid.length ? `<h2>Marked as paid</h2>\n${orderList(paid)}` : ''}
<h2>What this does not tell you</h2>
<ul><li>Whether your store’s revenue is back to normal. Correcting these orders is a separate matter.</li></ul>`;
};
const rejectedScreen = ({ orders, recoverable_paise }) => `<h1 tabindex="-1">Nothing was changed</h1>
<p>You rejected the fix, so this incident is closed.</p>
<dl class="figures split">
${figure('Recovered', inr(0), 'No order was marked as paid.')}
${figure('Not recovered', inr(recoverable_paise), `${count(orders.length)} ${orders.length === 1 ? 'is' : 'are'} still unpaid in your store, though the customers have paid.`)}
</dl>`;

// The follow-up asks three questions and answers each on its own: what the fix changed, whether more orders got stuck, and
// whether revenue recovered. With no fix there is no first question, and what was unknown is still said to be: the watch
// reads only orders and revenue. Revenue can be back while orders keep getting stuck, so neither answer hides the other. The
// last answer is the watch's verdict (e1/watch.mjs), put in words with the reason for it.
const APPLIED = {
  all: (paid, orders) => `${orders === 1 ? 'The order was' : `All ${orders} orders were`} marked as paid.`,
  some: (paid, orders) => `${paid} of ${orders} orders ${paid === 1 ? 'was' : 'were'} marked as paid.`,
  none: () => 'No order was marked as paid.',
};
// The fix is every part of it: the orders, and the repair when one was approved.
const fixed = ({ actions }, { changed, connection_repaired }) => {
  const parts = [changed, ...actions.includes('repair_connection') ? [connection_repaired ? 'all' : 'none'] : []];
  return parts.every(p => p === 'all') ? 'Yes.' : parts.every(p => p === 'none') ? 'No.' : 'Only in part.';
};
const RECOVERED = {
  resolved: ['Yes. Revenue is back to about its usual level.', `Neither day was more than ${WATCH.resolved_below_pct}% below usual.`],
  reopened: ['No. Revenue is still down.', `The second day was at least ${WATCH.reopened_below_pct}% below usual.`],
  between_thresholds: ['It cannot be told yet.', `To count as recovered, neither day may be more than ${WATCH.resolved_below_pct}% below usual. To count as still down, the second day must be at least ${WATCH.reopened_below_pct}% below. Neither is true here.`],
  sale_week: ['It cannot be told.', 'A sale was running, so these days cannot be compared with ordinary ones. A sale can hide a problem that is still there.'],
  no_clean_baseline: ['It cannot be told.', `There are fewer than ${WATCH.min_weeks} ordinary earlier weeks to compare with, so nobody can say what is usual.`],
};
const beside = ({ usual_paise, below_pct, weeks }) => usual_paise === null ? 'There is no ordinary earlier week to compare with.'
  : `${below_pct ? `${Math.abs(below_pct)}% ${below_pct > 0 ? 'below' : 'above'}` : below_pct === 0 ? 'The same as' : 'Against'} the usual ${h(inr(usual_paise))}, which is ${weeks.length === 1 ? 'one earlier week' : `the average of ${weeks.length} earlier weeks`}.`;
const newStuck = ({ orders, paise }) => orders ? `Yes. ${count(orders)} worth ${h(inr(paise))} got stuck in these 48 hours.` : 'No. No paid order was left pending in these 48 hours.';
const fixAnswer = (proposal, branch) => {
  const { orders, leaves_connection } = proposal, { applied, changed } = branch, unpaid = orders.filter(o => !applied.includes(o.id));
  return `<h2>Was the fix applied?</h2>
<p class="answer">${fixed(proposal, branch)} ${APPLIED[changed](applied.length, orders.length)}</p>
${unpaid.length && applied.length ? `<p>Still unpaid in your store:</p>\n${orderList(unpaid)}` : ''}
${leaves_connection ? '<p>The connection that Razorpay’s messages use was not part of this fix. It is still not repaired.</p>' : repair(proposal, branch)}`;
};
const stillUnknown = findings => findings.length ? `<h2>What is still unknown</h2>
<p>These 48 hours covered only orders and revenue. They do not answer:</p>
<ul>${findings.map(f => `<li>${h(f.text)}</li>`).join('\n')}</ul>` : '';
const laterScreen = ({ proposal, findings }, branch) => {
  const { recovered_paise, newly_stuck, windows, revenue } = branch, [answer, why] = RECOVERED[revenue.reason ?? revenue.fixed];
  return `<h1 tabindex="-1">48 hours later</h1>
<p>The simulated clock now reads <span class="time">${h(ist(windows.at(-1).to))}</span>.${proposal ? '' : ' Nothing in your store was changed.'}</p>
${proposal ? fixAnswer(proposal, branch) : ''}
<h2>Did ${proposal ? 'more' : 'any'} orders get stuck?</h2>
<p class="answer">${newStuck(newly_stuck)}</p>
${newly_stuck.orders ? '<p>Customers have paid for them, but your store does not count that money, so it is not in the revenue below.</p>' : ''}
<h2>Did your store’s revenue recover?</h2>
<p class="answer">${answer}</p>
<p>${why}${revenue.fixed === 'resolved' ? ` This does not show that ${proposal ? 'the fix was the reason' : 'the cause of the drop has gone'}.` : ''}</p>
<dl class="figures">
${windows.map((w, i) => figure(i ? 'Second day' : 'First day', inr(w.revenue_paise), `${beside(w)} ${hours(w)}.`)).join('\n')}
</dl>
${recovered_paise ? `<p>The first day includes ${h(inr(recovered_paise))} from the corrected orders. That money is not new sales.</p>` : ''}
${proposal ? '' : stillUnknown(findings.filter(f => f.standing === 'unknown'))}`;
};

// Once an incident is finished, and not before, the page offers the next one, when it has one. That is another store's,
// because the first can end with its connection broken and orders stuck.
const offer = next => next ? `
<div data-next><h2>There is a second incident</h2>
<p>Revenue has dropped at a different store. Find out what happened there.</p>
<a href="${h(next)}">See the second incident</a></div>` : '';

// The last incident ends with what the two show together. A visitor may have rejected the first one's fix, or never opened
// it, and this page cannot know, so it tells what was found there and not what the visitor did. The figures are that incident's.
const closing = before => {
  if (!before) return '';
  const { proposal: { orders, recoverable_paise }, gap: { unexplained_paise } } = before.incident;
  return `
<div data-next><h2>What the two incidents show</h2>
<ul><li>In the first incident, at a different store, there was something to correct: ${count(orders.length)} worth ${h(inr(recoverable_paise))}, paid by customers but not counted by the store. Correcting them would still leave ${h(inr(unexplained_paise))} of the drop unexplained.</li>
<li>In this one, the investigation found nothing to repair, so it recommended changing nothing.</li></ul>
<p>Correcting orders does not prove that a revenue drop is solved. A drop does not prove that something in the store is broken.</p>
<a href="${h(before.href)}">Go to the first incident</a></div>`;
};

// A decision leads to its own prepared branch. One with no branch has no screen to reach. With nothing to decide, the
// follow-up stands for no decision, and an empty data-result keeps the guard against a double-click.
const RESULT = { approve: approvedScreen, reject: rejectedScreen };
const resultScreens = ({ proposal, findings, branches }, next, before) => branches.monitor ? `<section data-screen="later" hidden data-result="">
${laterScreen({ proposal, findings }, branches.monitor)}${closing(before)}
<div>${go('decision', 'Back to the recommendation')}${restart}</div>${offer(next)}</section>` : CHOICES.filter(([name]) => branches[name]).map(([name]) => `<section data-screen="${name}" hidden data-result="${name}">
${RESULT[name](proposal, branches[name])}
<div>${name === 'approve' ? go('later', 'Move the clock 48 hours forward', true) : ''}${go('decision', 'Review the decision')}${restart}</div>${name === 'reject' ? offer(next) : ''}</section>${name === 'approve' ? `
<section data-screen="later" hidden data-result="approve">
${laterScreen({ proposal, findings }, branches.approve)}
<div>${go('approve', 'Back to what was changed')}${restart}</div>${offer(next)}</section>` : ''}`).join('\n');

// `next` is the address of the incident offered after this one. `before` is the incident before the last one, and its address.
export const demoHtml = (incident, { next, before } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal demo: your store’s revenue is down ${Math.round(incident.alert.gap_pct)}%</title><style>${CSS}${PAGE_CSS}${EXPLORER_CSS}</style></head>
<body><main>
${disclosure(incident, before?.incident)}
${alertScreen(incident.alert)}
${answerScreen(incident)}
${decisionScreen(incident)}
${resultScreens(incident, next, before)}
<noscript><p>This demonstration needs JavaScript to move past the alert.</p></noscript>
</main>
${explorerHtml([{ investigationId: INVESTIGATION, evidence: incident.evidence }], incident.disclosure.store)}
<script type="module">${CLIENT}</script></body></html>
`;
