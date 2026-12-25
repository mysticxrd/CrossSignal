// The merchant demo as one HTML page (entry point /runs/merchant). It takes an incident from readIncident and works out
// nothing itself: every figure, time and label on screen is that incident's. The screens are all in the page and one
// shows at a time, so a visit asks the server for nothing more, and a refresh starts again at the alert.
import { CSS, escapeHtml as h } from '../e1/view-html.mjs';
import { inr, ist } from '../e1/notices.mjs';

const STANDING = { confirmed: 'Confirmed', likely: 'Likely', unknown: 'Unknown' };

const PAGE_CSS = `
.strip p{display:inline}.strip p+p::before{content:" | "}
h1{font-size:28px;line-height:1.2;margin:4px 0 8px}h1:focus{outline:none}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:16px 0}
.figures dt{font-weight:600}.figures dd{margin:0}.figures b{display:block;font-size:26px}.time{white-space:nowrap}
.steps li{margin:14px 0}.steps h3{font-size:15px;margin:0}
.of{display:block;font-size:13px;font-weight:400;color:var(--muted)}[data-screen^=check] .learned{font-size:18px}
@media(prefers-reduced-motion:no-preference){[data-screen^=check]{animation:arrive .25s ease-out}@keyframes arrive{from{opacity:0;transform:translateY(8px)}}}
button{min-height:44px;cursor:pointer}.go{background:var(--ink);color:var(--card);font-weight:600}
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

// A finding never appears without how certain it is. Every check is here too, for whoever skipped them.
const findingsScreen = ({ findings, steps }) => `<section data-screen="findings" hidden>
<h1 tabindex="-1">What was found</h1>
<ul class="steps">
${findings.map(f => `<li><strong>${STANDING[f.standing]}:</strong> ${h(f.text)}</li>`).join('\n')}
</ul>
<h2>Every check behind this</h2>
<ol class="steps">
${steps.map(s => `<li><h3>${h(s.checked)}</h3>${step(s)}</li>`).join('\n')}
</ol>
${go('check-1', 'Replay the checks')}${go('alert', 'Back to the alert')}</section>`;

export const demoHtml = incident => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your store’s revenue is down · CrossSignal demo</title><style>${CSS}${PAGE_CSS}</style></head>
<body><main>
${disclosure(incident.disclosure)}
${alertScreen(incident.alert)}
${incident.steps.map(checkScreen).join('\n')}
${findingsScreen(incident)}
<noscript><p>This demonstration needs JavaScript to move past the alert.</p></noscript>
</main><script type="module">${CLIENT}</script></body></html>
`;
