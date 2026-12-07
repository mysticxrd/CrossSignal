// Ticket 28a: the merchant's view (e1/view.mjs) as one HTML page, phone first: it fits 390 px with no sideways
// scroll, and long ids and hashes wrap instead of widening the page. Every string is escaped here, so a record's
// text can never become markup. Pure: the same view gives the same bytes (decision `html-string`), so the live lab
// and a public replay serve the same page.
import { inr, ist } from './notices.mjs';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ESCAPES[c]);
const h = escapeHtml;
// Settled cost in micro-dollars, as dollars to four places.
export const usd = micros => `$${(micros / 1e6).toFixed(4)}`;

const CSS = `
:root{--ink:#1d2330;--muted:#5b6475;--line:#d9dde5;--card:#fff;--bg:#f4f5f8;--urgent:#b42318;--quiet:#3d6b45;--note:#fff7e0}
@media (prefers-color-scheme:dark){:root{--ink:#e7e9ee;--muted:#a3aab8;--line:#39404d;--card:#1c212b;--bg:#12161d;--urgent:#ff8a7a;--quiet:#8fd19e;--note:#2e2a1c}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:640px;margin:0 auto;padding:12px 16px 32px}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:12px 0}
h1{font-size:18px;margin:4px 0}h2{font-size:15px;margin:0 0 8px}
p,li{margin:4px 0;overflow-wrap:anywhere}
ul,ol{margin:0;padding-left:20px}
.strip{background:var(--note);font-size:13px}
.muted{color:var(--muted);font-size:13px}
.tag{display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:0 6px;margin-right:6px}
.urgent{color:var(--urgent);border:1px solid var(--urgent)}.quiet{color:var(--quiet);border:1px solid var(--quiet)}
.notice{border-top:1px solid var(--line);padding-top:8px;margin-top:8px;white-space:pre-line;overflow-wrap:anywhere}
.broken{color:var(--urgent)}
`;

const strip = ({ strip: s }) => `<section class="strip" aria-label="What is real">
<p><strong>Simulated:</strong> ${h(s.simulated)}</p><p><strong>Built:</strong> ${h(s.built)}</p>
<p><strong>Planned:</strong> ${h(s.planned)}</p><p>${h(s.trigger)}</p></section>`;

const clock = ({ clock: c }) => `<p><strong>Case clock (simulated):</strong> ${h(ist(c.case_at))}</p>`
  + (c.wall ? `<p class="muted">Real time: ${h(c.wall)}. The case clock moves only when you advance it or the agent waits.</p>` : '');

function dip({ dip: d }) {
  const until = d.until != null ? ` until ${h(ist(d.until))}` : '';
  if (d.n === null) return `<section><h2>Store revenue</h2><p>${h(d.text)}</p></section>`;
  const f = d.figures;
  return `<section><h2>Dip ${h(d.n)}: ${h(d.text)}${until}</h2>
<p>Store revenue from ${h(ist(f.dip_from))} to ${h(ist(f.dip_to))} was ${h(inr(f.dip_revenue_paise))}, ${h(f.gap_pct)}% below the same 24 h a week earlier (${h(inr(f.comparison_revenue_paise))}).</p>
<p class="muted">The dip opens at ${h(d.threshold_pct)}% below. Investigations so far: ${h(d.investigations)}.</p></section>`;
}

function progress({ progress: p }) {
  if (!p) return '';
  const state = p.in_flight ? 'Investigating now' : `Investigation ended: ${h(p.ended)}`;
  const broken = p.broken ? `<p class="broken">Run log breaks at seq ${h(p.broken.seq)}: ${h(p.broken.reason)}</p>` : '';
  const tools = p.tools.length ? `<ol>${p.tools.map(c => `<li>${h(c.tool)}${c.ran === false ? ' (not run)' : ''}</li>`).join('')}</ol>`
    : `<p class="muted">${p.in_flight ? 'No call shown yet.' : 'No call was made.'}</p>`;
  return `<section><h2>${state}</h2><p class="muted">${p.run_id ? `Run ${h(p.run_id)}${p.attempts > 1 ? ` (attempt ${h(p.attempts)})` : ''}` : 'No run log was opened.'}</p>${broken}
<p>${h(p.calls)} of ${h(p.calls + p.calls_left)} calls used (the proposal is not counted) · cost so far ${h(usd(p.cost_micros))}</p>${tools}
<p class="muted">The agent's own words appear only with its proposal.</p></section>`;
}

const inbox = ({ inbox: items, delivery }) => `<section aria-label="Notices"><h2>Notices (${h(items.length)})</h2>
<p class="muted">A simulated phone inbox: urgent notices buzz, quiet ones wait. Nothing is sent; planned: ${h(delivery.planned === 'whatsapp' ? 'WhatsApp' : delivery.planned)}.</p>
${items.map(n => `<div class="notice"><span class="tag ${n.buzz ? 'urgent' : 'quiet'}">${n.buzz ? 'Urgent' : 'Quiet'}</span><span class="muted">${h(ist(n.at))}</span>
${h(n.text)}</div>`).join('\n')}</section>`;

const outbox = ({ outbox: o }) => `<section aria-label="Customer outbox"><h2>Customer updates (${h(o.items.length)})</h2>
<p class="muted">Simulated and masked: no customer is contacted.</p>
${o.error ? `<p class="broken">${h(o.error)}</p>` : ''}${o.items.length ? `<ul>${o.items.map(x => `<li>${h(x.recipient)}: ${h(x.template)} (not sent)</li>`).join('')}</ul>` : ''}</section>`;

// The page for one view. `controls`, markup the caller has already escaped, lets the lab add its buttons without a
// second renderer; a replay passes none.
export function viewHtml(view, { controls = '' } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal lab</title><style>${CSS}</style></head><body><main>
<h1>CrossSignal · session ${h(view.session_id)}</h1>${strip(view)}${clock(view)}${controls}
${dip(view)}${progress(view)}${inbox(view)}${outbox(view)}
<p class="muted">Session log at seq ${h(view.cursor)} of ${h(view.last)}.</p></main></body></html>`;
}
