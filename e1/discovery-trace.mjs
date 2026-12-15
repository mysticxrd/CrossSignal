// The trace explorer renders only what turnHistory already verified and masked.
// The reader builds it only after the review stage allows the trace, so withholding happens on the server.
// Steps are selected by fragment links: moving through the trace never reloads the page or drops a draft.
import { escapeHtml as h } from './view-html.mjs';
import { inspector, resultTable } from './discovery-inspector.mjs';
import { callTimes } from './discovery-times.mjs';

const CALL = { ran: 'Ran', tool_error: 'Tool error', refused: 'Refused', harness_error: 'Harness error',
  unknown_result: 'Unrecognized result', missing_outcome: 'No outcome recorded' };
const DELIVERY = {
  included: 'Included in a later verified request',
  unmatched: 'Not found in the next verified request',
  no_later_request: 'Added to history · no later request was sent',
  unavailable: 'Added to history · this harness’s requests cannot be verified',
};
const NOTE = { nudge: 'Nudge', proposal_retry: 'Proposal retry', proposal: 'Proposal recorded' };
const REQUESTS = { verified: 'Rebuilt and matched to the logged hash and size',
  unavailable: 'Not reconstructable for this harness' };

export const traceCss = `
.explorer{display:grid;grid-template-columns:minmax(220px,1fr) minmax(0,2fr) minmax(260px,1fr);gap:16px;align-items:start;
  width:min(1360px,calc(100vw - 32px));margin:24px calc(50% - min(680px,50vw - 16px))}
.pane{min-width:0}.timeline,.notes{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto}
.timeline{display:block;font-size:inherit;border:1px solid var(--rule);border-radius:13px;padding:14px}
.timeline ol{list-style:none;margin:0;padding:0}.timeline ol ol{padding-left:14px;border-left:1px solid var(--rule);margin:2px 0 6px 6px}
.timeline li+li{margin-top:2px}.timeline .attempt{display:block;font-size:13px;font-weight:700;margin:10px 0 4px}
.timeline a{display:block;padding:4px 8px;border-radius:6px;color:inherit;text-decoration:none;font-size:14px}
.timeline a:hover{background:#edf6f4}.timeline a[aria-current]{background:#dcefeb;font-weight:650}
.timeline small,.step .eyebrow,.turn-steps small{display:block}
.turn-steps a{display:block;padding:5px 0;overflow-wrap:anywhere}
.turn-steps small{color:var(--muted);font-size:14px}
.order-links{display:flex;flex-wrap:wrap;gap:6px 12px;margin:10px 0}
.order-links a,.order-events a{display:inline-block;padding:5px 0;overflow-wrap:anywhere;max-width:100%}
.order-events{list-style:none;padding:0}.order-events li{border-top:1px solid var(--rule);padding:10px 0}
.order-events p{margin:4px 0;font-size:14px}
.inspector{margin-top:16px;overflow-wrap:anywhere}.inspector details{border-top:1px solid var(--rule)}
.inspector summary{padding:10px 0;font-weight:600}.inspector>details>summary{color:var(--accent);font-size:18px}
.inspector pre{padding:12px;background:#f6f8f8;border-radius:6px;line-height:1.55}
.trace-message{border-left:3px solid var(--role-color,var(--muted));padding:4px 12px;margin:12px 0;overflow-wrap:anywhere}
.trace-message strong{color:var(--role-color,var(--muted));font-size:14px}
.trace-message.system{--role-color:#565372}.trace-message.user{--role-color:#305a89}
.trace-message.assistant{--role-color:#006c62}.trace-message.tool{--role-color:#624d37}
.trace-message pre{margin:5px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.trace-table{max-width:100%;max-height:360px;overflow:auto;margin:8px 0}
.trace-table table{width:100%;border-collapse:collapse;font-size:14px}
.trace-table caption{text-align:left;color:var(--muted);padding-bottom:6px}
.trace-table th,.trace-table td{padding:6px 10px;text-align:left;min-width:7em;border:1px solid var(--rule);white-space:pre-wrap}
.trace-table thead th{position:sticky;top:0;background:#edf6f4}
.trace-table tbody th{font-weight:500;background:#f6f8f8}
.call-pair{border:1px solid var(--rule);border-radius:10px;padding:0 12px;overflow-wrap:anywhere}
.call-pair h3{font-size:15px}.call-pair .trace-message+.trace-message{border-top:1px solid var(--rule);padding-top:12px}
.inspect-values{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:6px 12px}
.inspect-values dd,.inspect-values dt{margin:0;font-size:14px;letter-spacing:0;font-weight:500}
@supports selector(:has(*)){.detail .step{display:none}
  .detail .step:target,.detail:not(:has(.step:target)) .step:first-child{display:block}}
.facts{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;padding:10px 0}
.facts dd{font-size:15px;font-weight:500;letter-spacing:0;white-space:pre-line}
.pin{background:none;color:var(--accent);border:1px solid var(--accent);padding:4px 10px;margin:8px 0;font-size:14px}
.pin[aria-pressed=true]{background:var(--accent);color:#fff}
.tabs{display:none;gap:4px;margin:16px 0 0}.tabbed .tabs{display:flex;grid-column:1/-1}
.tabs button{background:none;color:var(--ink);border:1px solid var(--rule)}.tabs [aria-selected=true]{background:var(--accent);color:#fff}
.tabbed{grid-template-columns:1fr}.tabbed>.pane:not(.active){display:none}.tabbed .pane{position:static;max-height:none}`;

// Progressive: without script the panes stack. Narrow screens get an ARIA tab list.
export const traceScript = `const explorer = document.querySelector(".explorer");
if (explorer) {
  // Reuse the masked request instead of sending a second copy of every previous turn.
  explorer.querySelectorAll("details[data-earlier]").forEach(panel => {
    panel.ontoggle = () => {
      if (!panel.open) return;
      const request = JSON.parse(panel.nextElementSibling.querySelector("pre").textContent);
      panel.querySelectorAll("pre").forEach((pre, index) => {
        pre.textContent = JSON.stringify(request.messages[index + 2], null, 2);
      });
      panel.ontoggle = null;
    };
  });
  const tabs = [...explorer.querySelectorAll("[role=tab]")];
  const panes = tabs.map(t => document.getElementById(t.getAttribute("aria-controls")));
  const links = [...explorer.querySelectorAll(".timeline a")];
  const show = (i, focus) => tabs.forEach((t, j) => {
    t.setAttribute("aria-selected", String(i === j));
    t.tabIndex = i === j ? 0 : -1;
    panes[j].classList.toggle("active", i === j);
    if (i === j && focus) t.focus();
  });
  const narrow = matchMedia("(max-width: 960px)");
  const layout = () => {
    explorer.classList.toggle("tabbed", narrow.matches);
    panes.forEach((p, j) => {
      if (narrow.matches) { p.setAttribute("role", "tabpanel"); p.setAttribute("aria-labelledby", tabs[j].id); }
      else { p.removeAttribute("role"); p.removeAttribute("aria-labelledby"); }
    });
  };
  const keys = (list, i, e, act, [back, on]) => {
    const k = { [on]: i + 1, [back]: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (k === undefined) return;
    e.preventDefault();
    act((k + list.length) % list.length);
  };
  // Open the pane that holds the fragment: a step after a link or Back, the saved notes after the first save.
  const follow = () => {
    // A link to the notes is not a step: leave the current step marked.
    const at = links.find(a => a.hash === location.hash)
      ?? (location.hash?.startsWith("#order-") ? links.find(a => a.hash === "#orders")
        : location.hash ? null : links.find(a => a.hash !== "#orders"));
    if (at) links.forEach(a => a === at ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current"));
    const target = location.hash && document.getElementById(location.hash.slice(1));
    target?.closest?.("details")?.setAttribute("open", ""); // An earlier saved entry sits in a collapsed list.
    show(Math.max(0, panes.findIndex(p => target && p.contains(target))));
    if (target?.classList?.contains?.("step")) target.focus();
  };
  tabs.forEach((t, i) => {
    t.onclick = () => show(i);
    t.onkeydown = e => keys(tabs, i, e, k => show(k, true), ["ArrowLeft", "ArrowRight"]);
  });
  links.forEach((a, i) => {
    a.onclick = () => show(1); // Reselecting the current step fires no hashchange.
    a.onkeydown = e => keys(links, i, e, k => links[k].focus(), ["ArrowUp", "ArrowDown"]);
  });
  // The pin lives in the notes form, so it saves, retries and keeps a draft with the rest of the review.
  // Selecting, linking or reading another step never touches it: only a pin button or the select changes it.
  const select = document.querySelector("select[name=pin]");
  const pins = [...explorer.querySelectorAll("[data-pin]")];
  const pinned = () => pins.forEach(b => b.setAttribute("aria-pressed", String(b.dataset.pin === select?.value)));
  pins.forEach(b => b.onclick = () => {
    if (!select) return;
    select.value = select.value === b.dataset.pin ? "" : b.dataset.pin;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  select?.addEventListener("change", pinned);
  pinned();
  narrow.addEventListener("change", layout);
  addEventListener("hashchange", follow);
  layout();
  follow();
}`;

function pretty(text) {
  if (typeof text !== 'string') return text == null ? 'Unavailable' : 'Unsupported payload format';
  try {
    const parsed = JSON.parse(text);
    if (JSON.stringify(parsed) === text) return JSON.stringify(parsed, null, 2);
  } catch { /* A malformed call is evidence too. */ }
  return text;
}

const facts = rows => `<dl class="facts">${rows.filter(([, v]) => v != null && v !== '')
  .map(([k, v]) => `<dt>${k}</dt><dd>${h(v)}</dd>`).join('')}</dl>`;
const step = (id, eyebrow, title, body, pin) =>
  `<div class="step" id="${id}" tabindex="-1"><p class="eyebrow">${h(eyebrow)}</p><h2>${h(title)}</h2>${pin
    ? `<button type="button" class="pin" data-pin="${pin}" aria-pressed="false">Pin as first observable failure</button>` : ''}${body}</div>`;
const link = (id, label, note) => `<a href="#${id}">${h(label)}${note ? `<small>${h(note)}</small>` : ''}</a>`;

function invocationTitle(i) {
  if (i.purpose === 'shorten_summary') return `Summary shortening · try ${i.try}`;
  return i.forced ? 'Forced proposal request' : 'Model request';
}

function tries(i) {
  if (!i.attempts.length) return 'No send recorded';
  return i.attempts.map(a => `Try ${a.attempt} · ${a.http_status == null ? 'no HTTP status' : 'HTTP ' + a.http_status}`
    + (a.error == null ? '' : ' · ' + (typeof a.error === 'string' ? a.error : JSON.stringify(a.error)))).join('\n');
}

function delivery(c) {
  if (!c.added_to_history) return c.returned ? 'Returned · not added to history' : 'Nothing returned';
  return DELIVERY[c.delivery] ?? 'Unknown';
}

// A pin names one immutable event: its attempt's chain head and its sequence number in that log.
export function pinTargets(history) {
  if (history.status !== 'recorded') return [];
  return history.attempts.flatMap(a => a.invocations.flatMap(i => [
    { seq: i.seq, label: `turn ${i.turn} · ${invocationTitle(i)}` },
    ...i.calls.map(c => ({ seq: c.seq, label: `turn ${i.turn} · ${c.tool}`
      + (i.calls.some(other => other !== c && other.tool === c.tool) ? ` · event ${c.seq}` : '') })),
  ]).sort((x, y) => x.seq - y.seq).map(t => ({ value: `${a.head}:${t.seq}`, id: `a${a.attempt}-e${t.seq}`,
    label: `Attempt ${a.attempt} · ${t.label}` })));
}

function payload(text) {
  const formatted = pretty(text);
  const original = typeof text === 'string' && formatted !== text
    ? '<details><summary>Recorded text · display copy</summary><pre tabindex="0">' + h(text) + '</pre></details>' : '';
  return '<pre tabindex="0">' + h(formatted) + '</pre>' + original;
}

function preview(c) {
  const status = c.status === 'ran' ? (c.records === 0 ? 'Empty page' : 'Successful call')
    : c.status === 'refused' ? 'Refused'
    : ['tool_error', 'harness_error'].includes(c.status) ? 'Failed' : 'Unavailable';
  return [status, 'event ' + c.seq,
    c.latency_ms == null ? null : c.latency_ms + ' ms',
    c.result_bytes == null ? null : c.result_bytes + ' bytes (UTF-8)',
    c.records == null ? null : c.records + (c.records === 1 ? ' record returned' : ' records returned'),
  ].filter(Boolean).join(' · ');
}

const orderId = ref => 'order-' + ref.slice(6);
const orderLink = ref => link(orderId(ref), '#' + ref.slice(6));
const contextLink = () => link('order-context', 'Other references and aggregate context');

// Each result stays on its original call step. Backlinks use the same attempt
// and event as the existing timeline, without creating new pin targets.
function orderNavigation(attempts) {
  const targets = attempts.at(-1)?.associations?.targets ?? [];
  const back = new Map();
  if (!targets.length) return { entry: '', pages: '', back };
  const index = link('orders', 'Browse by order');
  const addBack = (id, order) => {
    if (!back.has(id)) back.set(id, new Set());
    back.get(id).add(order);
  };
  const pages = [step('orders', 'Trace', 'Proposed orders',
    '<p>Orders named in proposed changes and questions for you, in proposal order.</p>'
    + '<div class="order-links">' + targets.map(orderLink).join('') + '</div>' + contextLink())];
  const context = 'Includes totals and references without a link to a proposed order. A total cannot identify individual contributors.';
  const explanation = 'A record can be returned without being cited. Request inclusion cannot establish what the model understood.';
  for (const order of [...targets, null]) {
    let body = '<div class="order-links">' + index + (order ? contextLink() : '') + '</div>'
      + '<p class="note">' + (order ? explanation : context) + '</p>';
    for (const a of attempts) {
      if (!a.associations) continue;
      const at = seq => `a${a.attempt}-e${seq}`;
      const jump = (seq, label) => {
        addBack(at(seq), order);
        return link(at(seq), label);
      };
      const applies = r => order ? r.order === order : !targets.includes(r.order);
      const events = [];
      for (const c of a.associations.calls) {
        const requests = c.requested.filter(applies);
        const rows = c.records.filter(applies);
        if (!requests.length && !rows.length && (order || !c.aggregate)) continue;
        const outcome = c.outcome == null ? '' : (c.returned ? ' · result ' : ' · outcome ') + c.outcome;
        const parts = [jump(c.call, `${c.tool} · call ${c.call}` + outcome)];
        if (requests.length) parts.push('Requested · ' + h(requests.map(r => r.ref).join(', ')));
        if (c.outcome == null) parts.push('No outcome recorded');
        if (c.aggregate && c.status === 'ran') parts.push('Aggregate context · no individual contribution established');
        for (const r of rows) {
          const refs = r.refs.length ? r.refs.join(', ') : 'Reference unavailable';
          parts.push('Returned · row ' + (r.index + 1) + ' · ' + h(refs)
            + (r.links.length ? ' · mentions ' + h(r.links.join(', ')) : '')
            + (order ? '' : ' · ' + h(r.order ?? 'Order link not established')));
        }
        if (c.included_in.length) parts.push('Included in verified requests · '
          + c.included_in.map(seq => jump(seq, 'event ' + seq)).join(', '));
        else if (c.returned) parts.push(DELIVERY[c.delivery] ?? 'Request inclusion not established');
        events.push({ seq: c.call, html: parts.map(p => '<p>' + p + '</p>').join('') });
      }
      for (const citation of a.associations.citations.filter(applies)) {
        const source = citation.side == null ? 'Proposal' : 'Side finding ' + (citation.side + 1);
        const refs = citation.returns.map(r => jump(r.call, `result ${r.outcome} · row ${r.index + 1}`));
        events.push({ seq: citation.proposal, html: jump(citation.proposal, source + ' · cited ' + citation.ref)
          + (order ? '' : '<p>' + h(citation.order ?? 'Order link not established') + '</p>')
          + '<p>' + (refs.length ? 'Returned at ' + refs.join(', ') : 'No matching return established in this attempt.') + '</p>' });
      }
      body += '<h3>Attempt ' + h(a.attempt) + '</h3>' + (events.length
        ? '<ol class="order-events">' + events.sort((x, y) => x.seq - y.seq).map(e => '<li>' + e.html + '</li>').join('') + '</ol>'
        : '<p>No matching event established in this attempt.</p>');
    }
    pages.push(step(order ? orderId(order) : 'order-context', 'Trace', order ? 'Order #' + order.slice(6)
      : 'Other references and aggregate context', body));
  }
  return { entry: index, pages: pages.join(''), back };
}

function orderBacklinks(orders) {
  if (!orders) return '';
  const links = [...orders].map(order => order ? orderLink(order) : contextLink()).join('');
  return '<details><summary>Order navigation</summary><div class="order-links">' + links + '</div></details>';
}

function callStep(a, at, c, pinning, verified) {
  const result = c.result ?? c.harness_error;
  const table = resultTable(c.result);
  const outcome = c.harness_error != null ? 'Error reported by harness' : c.outcome == null ? 'No outcome' : 'Tool result';
  return step(at(c.seq), `Attempt ${a.attempt} · tool call`, `${c.tool} · ${CALL[c.status] ?? c.status}`,
    facts([['Delivery', delivery(c)], ['Replies after inclusion', c.delivery === 'included' ? c.replies.length : null]])
    + '<p class="note">Delivery shows what a request carried. It cannot show what the model understood.</p>'
    + `<div class="call-pair"><h3>Call event ${h(c.seq)}${c.callId ? ' · ' + h(c.callId) : ''}</h3>`
    + (verified ? callTimes(c) : '')
    + `<div class="trace-message assistant"><strong>Assistant · Arguments</strong>${payload(c.arguments)}</div>`
    + `<div class="trace-message tool"><strong>${outcome}${c.outcome == null ? '' : ' · event ' + h(c.outcome)}</strong>`
    + (table ? table + '<details><summary>Full tool result · display copy</summary><pre tabindex="0">' + h(result)
      + '</pre></details>' : payload(result ?? 'No result recorded'))
    + '</div></div>',
    pinning && `${a.head}:${c.seq}`);
}

function noteStep(a, at, n) {
  const title = NOTE[n.type] + (n.type === 'proposal_retry' ? ` · try ${n.attempt}` : '');
  const citations = a.associations?.citations.filter(c => c.proposal === n.seq) ?? [];
  return step(at(n.seq), `Attempt ${a.attempt} · harness`, title,
    (n.text ? `<p class="words">${h(n.text)}</p>` : '<p class="note">Recorded from the propose call in this turn.</p>')
    + (citations.length ? '<h3>Cited records</h3><ul>' + citations.map(c =>
      '<li>' + link(at(c.call), c.ref) + '</li>').join('') + '</ul>' : ''));
}

// pinnedBy maps a step id to links back to the saved notes that pinned it; the notes link forward to the step.
export function traceExplorer(history, notes, { pinning = false, pinnedBy = new Map() } = {}) {
  const tabs = ['Trace', 'Detail', 'Notes'].map((name, i) => `<button type="button" role="tab" id="tab-${i}"
    aria-controls="${['pane-timeline', 'pane-detail', 'pane-notes'][i]}" aria-selected="${!i}">${name}</button>`).join('');
  let timeline, detail;
  if (history.status !== 'recorded') {
    timeline = '<p class="note">No trace to browse.</p>';
    detail = `<section class="warn" role="alert"><h2>Trace unavailable</h2>
      <p>The saved attempts could not be verified and put in order. Check the original log.</p></section>`;
  } else {
    const items = [], steps = [];
    for (const a of history.attempts) {
      const at = seq => `a${a.attempt}-e${seq}`;
      const ended = a.ended === 'priced_proposal' ? 'ended with a priced proposal'
        : `ended ${(a.ended ?? 'without a closing record').replaceAll('_', ' ')}`;
      // A shortener is its own request, but it runs inside the propose call that started it. Nest it there, in log order.
      const shorteners = new Map();
      for (const i of a.invocations) if (i.purpose === 'shorten_summary')
        shorteners.set(i.parent_call, [...shorteners.get(i.parent_call) ?? [], i]);
      const requestStep = (i, nested) => step(at(i.seq), `Attempt ${a.attempt} · turn ${i.turn}`, invocationTitle(i), facts([
        ['Tries', tries(i)], ['Reply', i.reply === null ? 'No reply recorded' : 'Recorded'],
        ['Forced by', i.forced ? i.forced_by ?? 'unknown' : null], ['Request', REQUESTS[a.requests] ?? 'Unknown'],
      ]) + (nested.length ? `<h3>Steps in this turn</h3><ol class="turn-steps">${nested.map(n => `<li>${n.preview ?? n.html}</li>`).join('')}</ol>` : '')
        + inspector(a, i), pinning && `${a.head}:${i.seq}`);
      const requestNote = i => `Turn ${i.turn}` + (i.attempts.length > 1 ? ` · ${i.attempts.length} tries` : '')
        + (i.reply === null ? ' · no reply' : '');
      const turns = a.invocations.filter(i => i.purpose !== 'shorten_summary').map(i => {
        const nested = [...i.calls.map(c => ({ seq: c.seq, html: link(at(c.seq), c.tool, `${CALL[c.status] ?? c.status} · event ${c.seq}`),
          preview: link(at(c.seq), c.tool, preview(c)),
          step: () => callStep(a, at, c, pinning, !!i.request?.body) })), ...i.notes.map(n => ({ seq: n.seq, html: link(at(n.seq), NOTE[n.type]),
          step: () => noteStep(a, at, n) })),
          ...i.calls.flatMap(c => shorteners.get(c.seq) ?? []).map(sh => ({ seq: sh.seq,
            html: link(at(sh.seq), invocationTitle(sh), requestNote(sh)), step: () => requestStep(sh, []) })),
        ].sort((x, y) => x.seq - y.seq);
        steps.push(requestStep(i, nested), ...nested.map(n => n.step()));
        return `<li>${link(at(i.seq), invocationTitle(i), requestNote(i))}${nested.length
          ? `<ol>${nested.map(n => `<li>${n.html}</li>`).join('')}</ol>` : ''}</li>`;
      });
      items.push(`<li><span class="attempt">Attempt ${a.attempt}${a.attempt > 1 ? ' · restart' : ''} · ${h(ended)}</span>
        <ol>${turns.join('') || '<li class="note">No model requests recorded.</li>'}</ol></li>`);
    }
    const orders = orderNavigation(history.attempts);
    timeline = orders.entry + `<ol>${items.join('')}</ol>`;
    detail = steps.map(s => s.replace(/^(<div class="step" id="([^"]+)" tabindex="-1">)/,
      (open, _, id) => open + (pinnedBy.get(id) ?? '') + orderBacklinks(orders.back.get(id))))
      .join('') + orders.pages || '<p>No steps recorded.</p>';
  }
  return `<div class="explorer"><div class="tabs" role="tablist" aria-label="Trace panes">${tabs}</div>
    <nav class="pane timeline" id="pane-timeline" aria-label="Trace steps"><h2>Trace</h2>${timeline}</nav>
    <div class="pane detail" id="pane-detail" aria-label="Selected step">${detail}</div>
    <aside class="pane notes" id="pane-notes" aria-label="Notes">${notes}</aside></div><script src="/trace.js"></script>`;
}
