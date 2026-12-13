import { inr, ist } from './notices.mjs';
import { escapeHtml as h } from './view-html.mjs';

const style = `
*{box-sizing:border-box}
:root{--ink:#172e36;--muted:#50666d;--rule:#d8e2e0;--accent:#006c62}
body{margin:0;background:#f4f7f6;color:var(--ink);font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
main,header{max-width:1000px;margin:auto;padding:0 24px}
header,nav,.row,li.ref{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{height:68px;border-bottom:1px solid var(--rule)}
.brand{font-weight:750;letter-spacing:-.6px;font-size:19px;display:flex;align-items:center;gap:10px}
.logo{width:24px;height:24px;display:flex;align-items:center;gap:3px;transform:skew(-18deg)}
.logo i{width:5px;height:14px;background:var(--accent);border-radius:2px}.logo i:nth-child(2){height:24px}
small,.eyebrow,dt,nav{font-size:13px;color:var(--muted);font-weight:550}
.eyebrow{text-transform:uppercase;letter-spacing:1.4px;font-weight:700;font-size:11px;color:var(--accent)}
nav{margin:22px 0;gap:8px;font-variant-numeric:tabular-nums}
a,.disabled{padding:9px 16px;border-radius:7px;text-decoration:none;color:var(--ink);border:1px solid #b5c9c6;background:white}
a[rel=next]{background:var(--accent);color:white;border-color:var(--accent)}a:hover{text-decoration:underline}
a:focus-visible{outline:3px solid #bd5d12;outline-offset:3px}.disabled{opacity:.55;background:transparent}
h1,h2,h3,p,ul,dl{margin:0}h1{font-size:clamp(23px,3.4vw,32px);letter-spacing:-.8px;line-height:1.25;margin:5px 0 22px}
h2{font-size:19px;letter-spacing:-.3px;line-height:1.35}h3{font-size:15px;margin:14px 0 6px}
p,ul{margin-top:8px}ul{padding-left:20px}li+li{margin-top:6px}
section{padding:21px 23px;background:#fff;border:1px solid var(--rule);border-radius:13px;margin-bottom:16px}
.alert{background:#173942;color:white}.alert small{color:#c8ddde}.alert h2{margin-top:4px}.alert .eyebrow{color:#93e0d1}
.layout{display:grid;grid-template-columns:minmax(0,1.75fr) minmax(0,1fr);gap:16px}
dl{display:grid;grid-template-columns:1fr 1fr;gap:12px;border-bottom:1px solid var(--rule);padding:15px 0}
dd{margin:0;font-weight:650;font-variant-numeric:tabular-nums;font-size:clamp(18px,2.8vw,25px);letter-spacing:-.65px}
.words{white-space:pre-line}.note{color:var(--muted);font-size:14px}
.warn{background:#fff7e8;border-color:#ecd5ad;color:#6e410c}
.refs{padding:0}.ref{font-size:13px;padding:6px 0;border-top:1px solid var(--rule)}.ref code{font-size:13px}
.ref span{flex:none;font-weight:650;color:var(--accent)}.ref .unread{color:#aa3c24}
footer{padding:4px 0 36px;color:var(--muted);font-size:13px}
@media(max-width:720px){main,header{padding:0 15px}.layout{display:block}section{padding:17px}
header{height:58px}.brand{font-size:16px}header small{font-size:12px}a,.disabled{padding:10px}nav{margin:16px 0}.row{display:block}}
@media(max-width:370px){dl{grid-template-columns:1fr}.brand{gap:4px}header small{text-align:right}}
`;

const list = items => `<ul>${items.map(item => `<li>${h(item)}</li>`).join('')}</ul>`;
function decision(c) {
  const effects = c.effects.length ? list(c.effects) : '<p>No changes proposed.</p>';
  const warnings = c.flags.length || c.confirmations.length ? `<section class="warn"><h2>Check before deciding</h2>
    ${c.flags.length ? list(c.flags) : ''}${c.confirmations.length ? '<h3>Second confirmation</h3>' + list(c.confirmations) : ''}</section>` : '';
  return `<section class="alert"><div class="row"><div class="eyebrow">Store revenue alert</div><small>${ist(c.alert)}</small></div>
    <h2>Revenue fell by ${inr(c.gap)} compared with the same 24 hours last week</h2></section>
    <div class="layout"><div><section><h2>Proposed fix</h2>
    <dl><div><dt>Recoverable</dt><dd>${inr(c.recoverable)}</dd><small>${c.orders} ${c.orders === 1 ? 'order' : 'orders'}</small></div>
    <div><dt>To capture</dt><dd>${inr(c.capture)}</dd></div></dl>
    <h3>What would change if approved</h3>${effects}
    ${c.recheck !== null ? `<p>Recheck at ${ist(c.recheck)}</p>` : ''}</section>
    <section><div class="eyebrow">Agent’s explanation</div><h2>${h(c.cause)}</h2>
    <p class="words">${h(c.agent.summary)}</p>${c.agent.cause_note ? `<p class="words note">${h(c.agent.cause_note)}</p>` : ''}</section>
    ${c.asks.length ? `<section><h2>Orders for you to decide</h2><small>Reasons from the agent</small>
    ${list(c.asks.map(a => `#${a.order_id} · ${a.reason}`))}</section>` : ''}</div>
    <aside><section><h2>Decision window</h2><p>${Math.floor(c.left / 3600)} h ${Math.floor(c.left % 3600 / 60)} min of case time left</p>
    <p class="note">Priced at ${ist(c.at)}<br>Expires ${ist(c.expires)}</p></section>
    ${warnings}<section><h2>Cited records</h2>${c.cited.length ? `<ul class="refs">${c.cited.map(r =>
      `<li class="ref"><code>${h(r.ref)}</code>${r.read ? '<span>Read</span>' : '<span class="unread">Not read</span>'}</li>`).join('')}</ul>`
      : '<p>No records cited.</p>'}</section></aside></div>`;
}

export function discoveryHtml(queue, position, card, review = null) {
  const total = review?.total ?? queue.proposals.length;
  const link = (n, rel, title) => n > 0 && n <= total ? `<a rel="${rel}" href="${review?.prefix ?? '/'}${n}">${title}</a>`
    : `<span class="disabled">${title}</span>`;
  const missing = queue.incomplete.length + queue.unreadable.length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Decision review · CrossSignal</title><style>${style}${review?.css ?? ''}</style></head><body>
    <header><div class="brand"><span class="logo" aria-hidden="true"><i></i><i></i><i></i></span>CrossSignal</div>
    <small>Simulated store · ${review ? 'Local review' : 'Read only'}</small></header><main>
    ${total ? `<nav aria-label="Runs">${link(position - 1, 'prev', '← Previous')}<span>${review ? 'Run' : 'Proposal'} ${position} of ${total}</span>
    ${link(position + 1, 'next', 'Next →')}</nav>` : ''}
    <div class="eyebrow">${review?.label ?? 'Decision review'}</div><h1>${review?.title ?? 'Could you safely decide what to do?'}</h1>
    ${review?.links ?? ''}
    ${card ? decision(card) : review ? '' : `<section class="warn" role="alert"><h2>${total ? 'Proposal unavailable' : 'No proposals to review'}</h2>
    <p>${total ? 'The saved record changed or could not be verified. Check the original log.' : 'Check the batch for complete priced proposals.'}</p></section>`}
    ${review?.body ?? ''}
    <footer>${missing || queue.unassigned_files ? `Incomplete or unreadable runs · ${missing} &nbsp; Unassigned files · ${queue.unassigned_files}<br>` : ''}
    This review cannot change the store. ${review ? 'Notes stay on this computer.' : 'Your responses are not recorded here.'}</footer></main></body></html>`;
}
