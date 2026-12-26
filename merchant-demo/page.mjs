// The merchant demo as one HTML page (entry point /runs/merchant). It takes an incident from readIncident and works out
// nothing itself: every figure, time and label on screen is that incident's. The screens are all in the page and one
// shows at a time, so a visit asks the server for nothing more, and a refresh starts again at the alert.
import { CSS, escapeHtml as h } from '../e1/view-html.mjs';
import { inr, ist } from '../e1/notices.mjs';

// How certain a finding is: the word, and no more than its claim's label supports (e1/merchant-claims.mjs). Unknown also
// holds what nobody checked, so it does not say that checking failed.
const STANDING = {
  confirmed: ['Confirmed', 'A record or report says this. It does not prove what caused the drop.'],
  likely: ['Likely', 'The investigation’s own explanation. No record confirms it.'],
  unknown: ['Unknown', 'There is no evidence here that settles this.'],
};

const PAGE_CSS = `
.strip p{display:inline}.strip p+p::before{content:" | "}
h1{font-size:28px;line-height:1.2;margin:4px 0 8px}h1:focus{outline:none}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:16px 0}
.figures dt{font-weight:600}.figures dd{margin:0}.figures b{display:block;font-size:26px}.time{white-space:nowrap}
.split{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}
.standing{border-left:4px solid var(--ink);padding-left:12px;margin:20px 0}.likely{border-left-style:dashed}.unknown{border-left-style:dotted}
.standing h2{font-size:18px;margin:0}
.steps li{margin:14px 0}.steps h3{font-size:15px;margin:0}
.of{display:block;font-size:13px;font-weight:400;color:var(--muted)}[data-screen^=check] .learned{font-size:18px}
@media(prefers-reduced-motion:no-preference){[data-screen^=check]{animation:arrive .25s ease-out}@keyframes arrive{from{opacity:0;transform:translateY(8px)}}}
details{margin:12px 0}summary{min-height:44px;padding:10px 0;cursor:pointer;font-weight:600}.fix{font-size:18px}
button{min-height:44px;cursor:pointer}button:disabled{color:var(--muted);border-style:dashed;cursor:not-allowed}.go{background:var(--ink);color:var(--card);font-weight:600}
:focus-visible{outline:3px solid #bd5d12;outline-offset:2px}
`;

// Changing screen moves to its top, where the disclosure is, and to its heading, so a keyboard or screen reader follows.
// Each move is a step in the browser's history, so its own Back goes to the screen before. A refresh starts again: at the
// alert, whatever that history holds, and at the top. A screen the page no longer has is the alert too.
const CLIENT = `
const screens = [...document.querySelectorAll('[data-screen]')];
const show = name => {
  const next = screens.find(screen => screen.dataset.screen === name) ?? screens[0];
  for (const screen of screens) screen.hidden = screen !== next;
  next.querySelector('h1').focus({ preventScroll: true });
  scrollTo(0, 0);
};
history.scrollRestoration = 'manual';
history.replaceState('alert', '');
addEventListener('popstate', event => show(event.state));
for (const button of document.querySelectorAll('[data-go]')) button.addEventListener('click', () => {
  history.pushState(button.dataset.go, '');
  show(button.dataset.go);
});`;

const disclosure = d => `<section class="strip" aria-label="What is real">
${[d.store, d.investigation, d.consequences, d.visitor].map(text => `<p>${h(text)}</p>`).join('\n')}</section>`;

// `detail` is markup: a time never breaks across two lines.
const figure = (name, amount, detail) => `<div><dt>${name}</dt><dd><b>${h(amount)}</b><span class="muted">${detail}</span></dd></div>`;
const hours = ({ from, to }) => [from, to].map(at => `<span class="time">${h(ist(at))}</span>`).join(' to ');

const alertScreen = a => `<section data-screen="alert">
<p class="muted">Revenue alert · ${h(ist(a.now))}</p>
<h1 tabindex="-1">Your store’s revenue is down ${h(a.gap_pct)}%</h1>
<p>You run this store. Before you change anything, find out what happened.</p>
<dl class="figures">
${figure('Last 24 hours', inr(a.dip_revenue_paise), hours(a.dip_window))}
${figure('Same hours a week earlier', inr(a.comparison_revenue_paise), hours(a.comparison_window))}
${figure('Difference', `${inr(a.gap_paise)} less`, `${h(a.gap_pct)}% down. The alert is raised at ${h(a.threshold_pct)}%.`)}
</dl>
<button type="button" class="go" data-go="check-1">See what was checked</button></section>`;

const go = (to, text, main) => `<button type="button"${main ? ' class="go"' : ''} data-go="${to}">${text}</button>`;
const step = s => `<p class="muted">Why: ${h(s.why)}</p><p class="learned">${h(s.learned)}</p>`;

// One check at a time, in the past tense: it already happened, and nothing here is running.
const checkScreen = (s, i, { length }) => `<section data-screen="check-${i + 1}" hidden>
<h1 tabindex="-1"><span class="of">Replay · check ${i + 1} of ${length}</span> ${h(s.checked)}</h1>
${step(s)}
${i + 1 < length ? go(`check-${i + 2}`, 'Next check', true) + go('findings', 'Skip to findings') : go('findings', 'See the findings', true)}
${go(i ? `check-${i}` : 'alert', i ? 'Previous check' : 'Back to the alert')}</section>`;

// The parts of the gap, all in the same size. One that is nothing is left out. The orders can be worth more than the gap,
// and a stuck order may have no fix proposed, so each part says only what it covers.
const gapParts = ({ explained_paise, untimed_paise, unexplained_paise }) => [
  ['Explained', explained_paise, 'Covered by orders that customers paid for during the drop and your store has not counted.'],
  ['Cannot be placed', untimed_paise, 'Covered by paid orders too, but the evidence does not show whether they were paid during the drop or outside it.'],
  ['Unexplained', unexplained_paise, 'No proposed fix accounts for this.'],
].filter(([, paise]) => paise > 0).map(([name, paise, detail]) => figure(name, inr(paise), detail)).join('\n');

// A finding never appears without how certain it is.
const group = (standing, findings) => {
  const [name, meaning] = STANDING[standing], own = findings.filter(f => f.standing === standing);
  return own.length ? `<div class="standing ${standing}"><h2>${name}</h2><p class="muted">${meaning}</p>
<ul>${own.map(f => `<li>${h(f.text)}</li>`).join('\n')}</ul></div>` : '';
};

// Every check is here too, for whoever skipped them.
const findingsScreen = ({ alert, gap, findings, steps, proposal }) => `<section data-screen="findings" hidden>
<h1 tabindex="-1">What was found</h1>
<p>Your store took ${h(inr(alert.gap_paise))} less than a week earlier. This is how much of that is explained.</p>
<dl class="figures split">
${gapParts(gap)}
</dl>
${Object.keys(STANDING).map(standing => group(standing, findings)).join('\n')}
<h2>Every check behind this</h2>
<ol class="steps">
${steps.map(s => `<li><h3>${h(s.checked)}</h3>${step(s)}</li>`).join('\n')}
</ol>
${go('decision', proposal ? 'See the proposed fix' : 'See the decision', true)}${go('check-1', 'Replay the checks')}${go('alert', 'Back to the alert')}</section>`;

const count = n => `${n} order${n === 1 ? '' : 's'}`;
const ACTION = {
  mark_orders_paid: ({ orders }) => `Mark ${count(orders.length)} as paid in your store.`,
  repair_connection: () => 'Repair the connection that Razorpay’s messages use, so your store can be told about later payments.',
};

// What the fix rests on and leaves out, whenever that is less than a reader would assume, and what it never does.
const limits = ({ matched_by, leaves_connection, recoverable_paise }, { explained_paise, untimed_paise, unexplained_paise }) => [
  'Nobody is charged again. Marking an order as paid takes no money.',
  untimed_paise + unexplained_paise > 0 && 'It does not show that the revenue drop is solved.',
  recoverable_paise > explained_paise && `${explained_paise ? `Only ${h(inr(explained_paise))}` : 'None'} of the ${h(inr(recoverable_paise))} is known to explain the drop.`,
  leaves_connection && 'It does not repair the connection that Razorpay’s messages use, so new orders could still get stuck.',
  matched_by === 'report' && 'The proof of payment is a report comparing the store with Razorpay. Its count and total match this fix exactly. The investigation did not open the payment records themselves, so it did not see what each payment was worth.',
].filter(Boolean).map(text => `<li>${text}</li>`).join('\n');

// A choice can be made only when what follows it was prepared. Ticket 07 makes a prepared one lead there.
const CHOICES = [['approve', 'Approve'], ['reject', 'Reject']];
const choices = branches => {
  const missing = CHOICES.filter(([name]) => !branches[name]).map(([, text]) => text);
  return `${CHOICES.map(([name, text]) => `<button type="button" data-decide="${name}"${branches[name] ? '' : ' disabled aria-describedby="unavailable"'}>${text} (simulated store)</button>`).join('')}
${missing.length ? `<p id="unavailable" class="muted">Not available yet: ${missing.join(' and ')}. What would follow has not been prepared.</p>` : ''}`;
};

const decisionScreen = ({ proposal, gap, branches }) => `<section data-screen="decision" hidden>
${proposal ? `<h1 tabindex="-1">The proposed fix</h1>
<ul class="fix">${proposal.actions.map(action => `<li>${ACTION[action](proposal)}</li>`).join('\n')}</ul>
<dl class="figures split">
${figure('Worth', inr(proposal.recoverable_paise), `The total of the ${count(proposal.orders.length)} it marks as paid.`)}
${gapParts({ ...gap, explained_paise: 0 })}
</dl>
<details><summary>List the ${count(proposal.orders.length)}</summary>
<ul>${proposal.orders.map(o => `<li>Order ${o.id}: ${h(inr(o.paise))}</li>`).join('\n')}</ul></details>
<h2>Before you decide</h2>
<ul class="limits">${limits(proposal, gap)}</ul>
${choices(branches)}` : `<h1 tabindex="-1">No change is proposed</h1>
<p>The investigation did not propose a fix, so there is nothing to approve.</p>
<dl class="figures split">
${gapParts(gap)}
</dl>`}
<div>${go('findings', 'Back to the findings')}</div></section>`;

export const demoHtml = incident => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your store’s revenue is down · CrossSignal demo</title><style>${CSS}${PAGE_CSS}</style></head>
<body><main>
${disclosure(incident.disclosure)}
${alertScreen(incident.alert)}
${incident.steps.map(checkScreen).join('\n')}
${findingsScreen(incident)}
${decisionScreen(incident)}
<noscript><p>This demonstration needs JavaScript to move past the alert.</p></noscript>
</main><script type="module">${CLIENT}</script></body></html>
`;
