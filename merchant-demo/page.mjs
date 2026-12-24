// The merchant demo as one HTML page (entry point /runs/merchant). It takes an incident from readIncident and works out
// nothing itself: every figure, time and label on screen is that incident's. The screens are all in the page and one
// shows at a time, so a visit asks the server for nothing more, and a refresh starts again at the alert.
import { CSS, escapeHtml as h } from '../e1/view-html.mjs';
import { inr, ist } from '../e1/notices.mjs';

const PAGE_CSS = `
.strip p{display:inline}.strip p+p::before{content:" | "}
h1{font-size:28px;line-height:1.2;margin:4px 0 8px}h1:focus{outline:none}
.figures{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:16px 0}
.figures dt{font-weight:600}.figures dd{margin:0}.figures b{display:block;font-size:26px}.time{white-space:nowrap}
.steps li{margin:14px 0}.steps h2{margin:0}
button{min-height:44px;cursor:pointer}.go{background:var(--ink);color:var(--card);font-weight:600}
:focus-visible{outline:3px solid #bd5d12;outline-offset:2px}
`;

// Changing screen moves to its top, where the disclosure is, and to its heading, so a keyboard or screen reader follows.
// A refresh starts at the top too, not where the last screen was scrolled to.
const CLIENT = `
history.scrollRestoration = 'manual';
for (const button of document.querySelectorAll('[data-go]')) button.addEventListener('click', () => {
  for (const screen of document.querySelectorAll('[data-screen]')) screen.hidden = screen.dataset.screen !== button.dataset.go;
  document.querySelector('[data-screen]:not([hidden]) h1').focus({ preventScroll: true });
  scrollTo(0, 0);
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
<button type="button" class="go" data-go="investigation">See what was checked</button></section>`;

const investigationScreen = steps => `<section data-screen="investigation" hidden>
<h1 tabindex="-1">What was checked</h1>
<ol class="steps">
${steps.map(s => `<li><h2>${h(s.checked)}</h2><p class="muted">${h(s.why)}</p><p>${h(s.learned)}</p></li>`).join('\n')}
</ol>
<button type="button" data-go="alert">Back to the alert</button></section>`;

export const demoHtml = incident => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your store’s revenue is down · CrossSignal demo</title><style>${CSS}${PAGE_CSS}</style></head>
<body><main>
${disclosure(incident.disclosure)}
${alertScreen(incident.alert)}
${investigationScreen(incident.steps)}
<noscript><p>This demonstration needs JavaScript to move past the alert.</p></noscript>
</main><script type="module">${CLIENT}</script></body></html>
`;
