// Ticket 28a: the merchant's view (e1/view.mjs) as one HTML page, phone first: it fits 390 px with no sideways
// scroll, and long ids and hashes wrap instead of widening the page. Every string is escaped here, so a record's
// text can never become markup. Pure: the same view gives the same bytes (decision `html-string`), so the live lab
// and a public replay serve the same page.
import { inr, ist, UNSURE, WHY } from './notices.mjs';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ESCAPES[c]);
const h = escapeHtml;
// Settled cost in micro-dollars, as dollars to four places.
export const usd = micros => `$${(micros / 1e6).toFixed(4)}`;

export const CSS = `
:root{--ink:#1d2330;--muted:#5b6475;--line:#d9dde5;--card:#fff;--bg:#f4f5f8;--urgent:#b42318;--quiet:#3d6b45;--note:#fff7e0}
@media (prefers-color-scheme:dark){:root{--ink:#e7e9ee;--muted:#a3aab8;--line:#39404d;--card:#1c212b;--bg:#12161d;--urgent:#ff8a7a;--quiet:#8fd19e;--note:#2e2a1c}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{max-width:640px;margin:0 auto;padding:12px 16px 32px}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:12px 0}
h1{font-size:18px;margin:4px 0}h2{font-size:15px;margin:0 0 8px}
p,li{margin:4px 0}
ul,ol{margin:0;padding-left:20px}
.strip{background:var(--note);font-size:13px}
.muted{color:var(--muted);font-size:13px}
.tag{display:inline-block;font-size:12px;font-weight:600;border-radius:4px;padding:0 6px;margin-right:6px}
.urgent{color:var(--urgent);border:1px solid var(--urgent)}.quiet{color:var(--quiet);border:1px solid var(--quiet)}
.notice{border-top:1px solid var(--line);padding-top:8px;margin-top:8px;white-space:pre-line}
.broken{color:var(--urgent)}
.card{border:2px solid var(--ink)}.agent{border-left:3px solid var(--line);padding-left:8px}
.read{color:var(--quiet)}.unread{color:var(--urgent)}
form label{display:block;margin:6px 0}button{font:inherit;padding:8px 16px;margin:8px 8px 0 0;border-radius:6px;border:1px solid var(--ink);background:var(--card);color:var(--ink)}
.ops li{border-top:1px solid var(--line);padding:6px 0}.ops li span{display:block}
.tiers{margin:0}.tiers dt{font-weight:600}.tiers dd{margin:0 0 6px}
`;

export const strip = ({ strip: s }) => `<section class="strip" aria-label="What is real">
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

const left = s => `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;

// Ticket 28f: the checklist's answer beside the fix, and each field where it differs (e1/view-baseline.mjs).
const FIELD = { cause: 'Cause', kind: 'Action', orders: 'Orders targeted', rupees: 'Recoverable' };
function baseline(b) {
  if (!b) return '';
  const head = '<h2>The checklist\'s answer</h2>';
  if (!b.ran) return `${head}<p class="muted">${h(b.text)}</p>`;
  return `${head}<p class="muted">A code-only checklist read the same records at the same case time. You are not approving it.</p>
<p>${h(b.cause)}: ${h(b.kind)}, ${h(b.rupees)} recoverable on ${h(b.recoverable_orders)} order${b.recoverable_orders === 1 ? '' : 's'}.</p>
${b.differs.length ? `<ul>${b.differs.map(d => `<li>${h(FIELD[d.field] ?? d.field)}: this fix ${h(d.fix)}; the checklist ${h(d.checklist)}</li>`).join('')}</ul>`
    : '<p>It agrees with this fix on cause, action, orders and rupees.</p>'}`;
}
const DECIDED = { approved: 'You approved it.', rejected: 'You rejected it.' };

// The approval card (section 5 decision 11), in its order. With `decide`, the live lab's form, only at the log's last
// line: approve needs every escalation's box ticked, reject needs none. A replay never gets the form.
function card({ card: c, cursor, last }, decide) {
  if (!c) return '';
  const e = c.end_state, a = c.agent;
  const form = decide && c.decidable && cursor === last ? `<form method="post" action="/decide"><input type="hidden" name="run_id" value="${h(c.run_id)}"><input type="hidden" name="priced_hash" value="${h(c.priced_hash)}">
${c.escalations.map(x => `<label><input type="checkbox" name="confirm" value="${h(x.name)}" required> I confirm: ${h(x.text)}</label>`).join('')}
<button name="approved" value="yes">Approve</button><button name="approved" value="no" formnovalidate>Reject</button></form>` : '';
  return `<section class="card" aria-label="Approval card"><h2>Proposed fix</h2>${c.broken ? `<p class="broken">${h(c.broken)}</p>` : ''}
<p><strong>If you approve:</strong> ${e.recoverable_paise || e.captured_paise ? `${h(inr(e.recoverable_paise))} recovered on ${h(e.recoverable_orders.length)} orders${e.captured_paise ? `, ${h(inr(e.captured_paise))} captured` : ''}` : 'no money moves'}.</p>
<ul>${e.effects.map(x => `<li>${h(x)}</li>`).join('')}</ul>
<p><strong>Cause:</strong> ${h(c.cause)}</p>
<div class="agent"><p class="muted">Written by the agent</p><p>${h(a.summary)}</p>${a.cause_note ? `<p>${h(a.cause_note)}</p>` : ''}</div>
<h2>Records it cites</h2><ul>${c.cited.map(r => `<li>${h(r.ref)} ${r.read === null ? '<span class="muted">could not check</span>' : r.read ? '<span class="read">read</span>' : '<span class="unread">not read</span>'}</li>`).join('')}</ul>
${c.flags.length ? `<h2>Flags</h2><ul>${c.flags.map(f => `<li>${h(f.text)}</li>`).join('')}</ul>` : ''}
${c.escalations.length && !form ? `<h2>Second confirmation</h2><ul>${c.escalations.map(x => `<li>${h(x.text)}</li>`).join('')}</ul>` : ''}
${c.asks.length ? `<h2>Orders for you to decide</h2><div class="agent"><p class="muted">Reasons written by the agent</p><ul>${c.asks.map(x => `<li>#${h(x.order_id)}: ${h(x.reason)}</li>`).join('')}</ul></div>` : ''}
${baseline(c.baseline)}
<p><strong>${c.decided ? h(DECIDED[c.decided] ?? `Not run: ${c.declined}.`) : `${h(left(c.left_s))} of case time left`}</strong> (expires ${h(ist(c.expiry))}).</p>${form}</section>`;
}

const OPERATIONS = { capture_payment: 'Capture payment', mark_paid: 'Mark paid', update_plugin: 'Update the Razorpay plugin',
  rollback_deploy: 'Roll back the deploy', enable_webhook: 'Enable the Razorpay webhook', notify: 'Prepare customer update' };
const OUTCOMES = { landed: 'Applied', reconciled: 'Confirmed on re-read', refused: 'Refused', not_sent: 'Not sent' };
const HALT = { stop: 'Stopped by a person', switch: 'Stopped by the operator switch', unreadable: 'Stopped because a control could not be read' };
const LANDED = { verified: 'Applied operations verified', mismatch: 'A mismatch was found' };
const FIXED = { resolved: 'Revenue returned to its usual level', uncertain: 'The watch could not tell', reopened: 'Revenue is still down' };

export function execution({ execution: e, cursor, last }) {
  if (!e) return '';
  const form = e.can_stop && cursor === last ? `<form method="post" action="/stop"><input type="hidden" name="run_id" value="${h(e.run_id)}">
<button>Stop this fix</button><p class="muted">Stops further operations for this fix. Applied operations stay in place.</p></form>` : '';
  const reason = WHY[e.decision_reason];
  const rows = e.rows.length ? `<ol class="ops">${e.rows.map(r => `<li>${h(OPERATIONS[r.op] ?? 'Operation')}${r.order_id == null ? '' : ` for order #${h(r.order_id)}`}${r.amount_paise == null ? '' : ` · ${h(inr(r.amount_paise))}`}
<span class="muted">${h(OUTCOMES[r.outcome] ?? (e.finished ? 'Outcome unknown' : 'Awaiting outcome'))}</span></li>`).join('')}</ol>` : '<p>No operation logged.</p>';
  const activity = e.activity.length ? `<ul>${e.activity.map(a => `<li>${h(a.type === 'resume' ? 'Execution resumed' : HALT[a.by] ?? 'Execution stopped')}</li>`).join('')}</ul>` : '';
  const broken = e.broken ? `<p class="broken">Run log breaks at seq ${h(e.broken.seq)}: ${h(e.broken.reason)}</p>` : '';
  return e.fix || e.broken ? `<section><h2>Execution</h2>${broken}${typeof reason === 'string' ? `<p>Fix blocked: ${h(reason)}.</p>` : ''}${e.broken ? '' : rows}${activity}${form}</section>` : '';
}

export function stamp(s, previous = false) {
  if (!s) return '';
  const fixed = s.watching ? 'Watching revenue' : FIXED[s.fixed] ?? 'Not run';
  const checked = Object.hasOwn(LANDED, s.landed) || Object.hasOwn(FIXED, s.fixed) || typeof s.realised === 'number';
  const caption = checked ? 'Checked by re-reading Razorpay and WooCommerce, without knowing the right answer' : 'No check has finished for this fix.';
  const split = s.split_by_stop.length ? `<ul>${s.split_by_stop.map(x => `<li>Order #${h(x.id)} was charged and still needs to be marked paid. ${h(HALT[x.by] ?? 'Execution stopped')}.</li>`).join('')}</ul>` : '';
  return `<section><h2>${previous ? 'Previous verification stamp' : 'Verification stamp'}</h2><p class="muted">${caption}</p>
<dl class="tiers"><dt>Landed</dt><dd>${h(LANDED[s.landed] ?? 'Not run')}</dd>
<dt>Fixed</dt><dd>${h(fixed)}${UNSURE[s.reason] ? ` · ${h(UNSURE[s.reason])}` : ''}</dd>
<dt>Realised</dt><dd>${h(typeof s.realised === 'number' ? inr(s.realised) : 'Not run')}</dd></dl>${split}</section>`;
}

const inbox = ({ inbox: items, delivery }) => `<section aria-label="Notices"><h2>Notices (${h(items.length)})</h2>
<p class="muted">A simulated phone inbox: urgent notices buzz, quiet ones wait. Nothing is sent; planned: ${h(delivery.planned === 'whatsapp' ? 'WhatsApp' : delivery.planned)}.</p>
${items.map(n => `<div class="notice"><span class="tag ${n.buzz ? 'urgent' : 'quiet'}">${n.buzz ? 'Urgent' : 'Quiet'}</span><span class="muted">${h(ist(n.at))}</span>
${h(n.text)}</div>`).join('\n')}</section>`;

const outbox = ({ outbox: o }) => `<section aria-label="Customer outbox"><h2>Customer updates (${h(o.items.length)})</h2>
<p class="muted">Simulated and masked: no customer is contacted.</p>
${o.error ? `<p class="broken">${h(o.error)}</p>` : ''}${o.items.length ? `<ul>${o.items.map(x => `<li>${h(x.recipient)}: ${h(x.template)} (not sent)</li>`).join('')}</ul>` : ''}</section>`;

// The page for one view. `controls`, markup the caller has already escaped, lets the lab add its buttons without a
// second renderer; a replay passes none. `decide` adds the card's approve and reject form (the live lab only), and
// `refresh` reloads the page every second while the lab works.
export function viewHtml(view, { controls = '', decide = false, refresh = false } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal lab</title>${refresh ? '<meta http-equiv="refresh" content="1">' : ''}<style>${CSS}</style></head><body><main>
<h1>CrossSignal · session ${h(view.session_id)}</h1>${strip(view)}${clock(view)}${controls}
${dip(view)}${card(view, decide)}${execution(view)}${stamp(view.execution?.stamp)}${stamp(view.previous_stamp, true)}${progress(view)}${inbox(view)}${outbox(view)}
<p class="muted">Session log at seq ${h(view.cursor)} of ${h(view.last)}.</p></main></body></html>`;
}
