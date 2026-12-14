import { inr, ist } from './notices.mjs';
import { escapeHtml as h } from './view-html.mjs';
import { TEMPLATE } from './view-card.mjs';

const style = `
*{box-sizing:border-box}
:root{--ink:#172e36;--muted:#50666d;--rule:#d8e2e0;--accent:#006c62}
body{margin:0;background:#fff;color:var(--ink);font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
main,header{max-width:980px;margin:auto;padding:0 22px}
main.proposal{max-width:700px}
header,nav,.row,li.ref{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{height:68px;border-bottom:1px solid var(--rule)}
.brand{font-weight:750;letter-spacing:-.6px;font-size:19px;display:flex;align-items:center;gap:10px}
.logo{width:24px;height:24px;display:flex;align-items:center;gap:3px;transform:skew(-18deg)}
.logo i{width:5px;height:14px;background:var(--accent);border-radius:2px}.logo i:nth-child(2){height:24px}
small,.eyebrow,dt,nav{font-size:13px;color:var(--muted);font-weight:550}
.eyebrow{text-transform:uppercase;letter-spacing:1.4px;font-weight:700;font-size:11px;color:var(--accent)}
nav{gap:6px;font-variant-numeric:tabular-nums}
header small{margin-right:auto}
footer .links p{margin:0}
.window{display:flex;gap:0 16px;flex-wrap:wrap}
nav a,.disabled{padding:6px 10px;font-size:19px;color:inherit;text-decoration:none}
a{color:var(--accent)}nav a:hover{background:#edf6f4;border-radius:6px}
:focus-visible{outline:3px solid #bd5d12;outline-offset:3px}.disabled{opacity:.4}
h1,h2,h3,p,ul,dl{margin:0}h1{font-size:clamp(23px,3.4vw,32px);letter-spacing:-.8px;line-height:1.25;margin:5px 0 22px}
h2{font-size:19px;letter-spacing:-.3px;line-height:1.35}h3{font-size:15px;margin:14px 0 6px}
p,ul{margin-top:8px}ul{padding-left:20px}li+li{margin-top:6px}
section{padding:21px 23px;background:#fff;border:1px solid var(--rule);border-radius:13px;margin-bottom:16px}
article,main>h1{margin-top:32px}
article h1{margin:5px 0 0;font-size:clamp(26px,4vw,36px);letter-spacing:-1.3px}
article section{border:none;padding:0;margin:24px 0}
article h2{margin:4px 0}
article .fix{border-block:1px solid var(--rule);border-radius:0;padding:18px 0}
article .warn{border-left:3px solid #c48527;border-radius:0 7px 7px 0;padding:13px 18px}
article .warn h2{font-size:16px}
dl{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:14px 0 4px}
dd{margin:0;font-weight:650;font-variant-numeric:tabular-nums;font-size:clamp(18px,2.8vw,25px);letter-spacing:-.65px}
.words{white-space:pre-line}.note{color:var(--muted);font-size:14px}
.warn{background:#fff7e8;border-color:#ecd5ad;color:#6e410c}
.refs{padding:0}.ref{font-size:13px;padding:6px 0;border-top:1px solid var(--rule)}.ref code{font-size:13px}
.ref span{flex:none;font-weight:650;color:var(--accent)}.ref .unread{color:#aa3c24}
article details,article .empty{border-bottom:1px solid var(--rule);margin:0}
article details summary,article .empty{display:flex;gap:10px;align-items:center;padding:13px 0;font-weight:600;font-size:15px}
summary{cursor:pointer}
article summary small{margin-left:auto;text-align:right}
article summary:before{content:"+";color:var(--accent);font-size:18px}article [open] summary:before{content:"−"}
article details ul{margin:0 0 16px}.unread{color:#aa3c24}
.impression{margin:24px 0}.impression>summary{display:inline-flex;align-items:center;gap:16px;padding:11px 17px;background:var(--accent);color:white;border-radius:8px}
.impression>summary:after{content:"→"}.impression[open]>summary:after{content:"↑"}
.impression section{margin-top:12px}
footer{margin-top:36px;padding:16px 0 36px;color:var(--muted);font-size:13px}
@media(max-width:720px){main,header{padding:0 16px}section{padding:16px}
header{height:60px}.brand{font-size:16px}header small{font-size:12px}nav{gap:2px}.row{flex-wrap:wrap;gap:4px}}
@media(max-width:500px){header{height:auto;padding-block:10px;flex-wrap:wrap;gap:0 10px}
header small{order:3;flex-basis:100%}article{margin-top:20px}nav{font-size:12px}nav a,.disabled{padding:4px 6px}}
`;

const list = items => `<ul>${items.map(item => `<li>${h(item)}</li>`).join('')}</ul>`;
function actions(c) {
  if (!c.effects.length) return '<p>No changes proposed.</p>';
  const ids = new Set(c.targets.flatMap(t => t.order_ids));
  const summaries = c.targets.map(({ type, order_ids, template }, i) => {
    const count = order_ids.length + (order_ids.length === 1 ? ' order' : ' orders');
    if (type === 'capture_payments') return `Payments captured on ${count}`;
    if (type === 'mark_orders_paid') return `${count} marked paid`;
    if (type === 'notify') return `Customers of ${count} sent “${TEMPLATE[template] ?? template}” (simulated, masked)`;
    return c.effects[i];
  });
  return '<p class="note">What would change if approved</p>' + list(summaries) + (ids.size ? `<details><summary>Affected orders<small>${ids.size}</small></summary>
    ${list(c.effects.filter((_, i) => c.targets[i].order_ids.length))}</details>` : '');
}

function decision(c, heading) {
  const unread = c.cited.filter(r => !r.read).length;
  const warnings = c.flags.length || c.confirmations.length ? `<section class="warn"><h2>Check before deciding</h2>
    ${c.flags.length ? list(c.flags) : ''}${c.confirmations.length ? '<h3>Second confirmation</h3>' + list(c.confirmations) : ''}</section>` : '';
  return `<article><div class="row"><div class="eyebrow">Store revenue alert</div><small>${ist(c.alert)}</small></div>
    <${heading}>Revenue fell by ${inr(c.gap)}</${heading}><div class="note">Compared with the same 24 hours last week</div>
    <section class="fix"><h2>Proposed fix</h2>${actions(c)}
    <dl><div><dt>Recoverable</dt><dd>${inr(c.recoverable)}</dd><small>${c.orders} ${c.orders === 1 ? 'order' : 'orders'}</small></div>
    <div><dt>To capture</dt><dd>${inr(c.capture)}</dd></div></dl>
    ${c.recheck !== null ? `<p>Recheck at ${ist(c.recheck)}</p>` : ''}
    <p class="note">${Math.floor(c.left / 3600)} h ${Math.floor(c.left % 3600 / 60)} min of case time left
    <span class="window"><span>Priced at ${ist(c.at)}</span><span>Expires ${ist(c.expires)}</span></span></p></section>
    <section><div class="eyebrow">Agent’s explanation</div><h2>${h(c.cause)}</h2>
    <p class="words">${h(c.agent.summary)}</p>${c.agent.cause_note ? `<p class="words note">${h(c.agent.cause_note)}</p>` : ''}</section>
    ${c.asks.length ? `<section><h2>Orders for you to decide</h2><small>Reasons from the agent</small>
    ${list(c.asks.map(a => `#${a.order_id} · ${a.reason}`))}</section>` : ''}
    ${warnings}${c.cited.length ? `<details><summary>Cited records<small${unread ? ' class="unread"' : ''}>${c.cited.length - unread} read · ${unread} unread</small></summary>
    <ul class="refs">${c.cited.map(r =>
      `<li class="ref"><code>${h(r.ref)}</code>${r.read ? '<span>Read</span>' : '<span class="unread">Not read</span>'}</li>`).join('')}</ul></details>`
      : '<p class="empty">No records cited.</p>'}</article>`;
}

export function discoveryHtml(queue, position, card, review = null) {
  const total = review?.total ?? queue.proposals.length;
  const link = (n, rel, title, arrow) => n > 0 && n <= total
    ? `<a rel="${rel}" href="${review?.prefix ?? '/'}${n}" aria-label="${title}" title="${title}">${arrow}</a>`
    : `<span class="disabled" aria-hidden="true">${arrow}</span>`;
  const first = card && !review?.title && !review?.saved;
  const progress = review ? `<div class="eyebrow">${review.label}</div>${review.links}` : '';
  const missing = queue.incomplete.length + queue.unreadable.length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Decision review · CrossSignal</title><style>${style}${review?.css ?? ''}</style></head><body>
    <header><div class="brand"><span class="logo" aria-hidden="true"><i></i><i></i><i></i></span>CrossSignal</div>
    <small>Simulated store${review ? '' : ' · Read only'}</small>
    ${total ? `<nav aria-label="Runs">${link(position - 1, 'prev', 'Previous', '←')}<span>${review ? 'Run' : 'Proposal'} ${position} of ${total}</span>
    ${link(position + 1, 'next', 'Next', '→')}</nav>` : ''}</header>
    <main${first ? ' class="proposal"' : ''}>
    ${first ? '' : progress}${review?.title ? `<h1>${review.title}</h1>` : ''}
    ${card ? decision(card, review?.title ? 'h2' : 'h1') : review ? '' : `<section class="warn" role="alert"><h2>${total ? 'Proposal unavailable' : 'No proposals to review'}</h2>
    <p>${total ? 'The saved record changed or could not be verified. Check the original log.' : 'Check the batch for complete priced proposals.'}</p></section>`}
    ${review?.body ?? ''}
    <footer>${first ? progress : ''}${missing || queue.unassigned_files ? `Incomplete or unreadable runs · ${missing} &nbsp; Unassigned files · ${queue.unassigned_files}<br>` : ''}
    This review cannot change the store. ${review ? 'Notes stay on this computer.' : 'Your responses are not recorded here.'}</footer></main></body></html>`;
}
