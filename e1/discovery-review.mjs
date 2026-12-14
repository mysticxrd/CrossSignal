import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gradedLogs } from '../scripts/e1-watch-table.mjs';
import { canonicalJson } from './canonical.mjs';
import { decisionCard, maskedFields } from './discovery-card.mjs';
import { discoveryHtml } from './discovery-html.mjs';
import { binding } from './discovery-notes.mjs';
import { discoveryQueue } from './discovery.mjs';
import { inr, ist } from './notices.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { escapeHtml as h, execution, stamp } from './view-html.mjs';
import { runView } from './view-run.mjs';

const css = `
textarea,button{font:inherit;border-radius:7px;padding:10px 13px}
textarea{display:block;width:100%;margin:5px 0 14px;border:1px solid #90aaa6;color:var(--ink)}
fieldset{border:none;padding:0;margin:12px 0}label,legend,summary{font-weight:600}
input{accent-color:var(--accent);margin:12px 5px 12px 0}label+label{margin-left:24px}
button{background:var(--accent);color:white;border:none;font-weight:650;cursor:pointer}
summary{cursor:pointer;padding:8px 0}details+details{border-top:1px solid var(--rule)}
pre{white-space:pre-wrap;max-height:360px;overflow:auto;font-size:13px}
.saved{background:#e7f5ef}.links{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}
[role=alert]{color:#96341a;font-weight:600}button:disabled{opacity:.6}`;

// Keep the form mounted on failures, including when the reader has stopped.
export const saveScript = `const form = document.querySelector("form");
const panel = form.closest('details.impression');
panel?.addEventListener('toggle', () => {
  if (panel.open) panel.scrollIntoView({ block: 'nearest' });
});
form.onsubmit = async event => {
  event.preventDefault();
  const status = form.querySelector("output"), button = form.querySelector("button");
  button.disabled = true;
  status.textContent = "Saving…";
  try {
    const response = await fetch(form.action, {method:"POST", body:new URLSearchParams(new FormData(form))});
    if (!response.ok) throw Error();
    const next = new URL(await response.text(), location.href);
    if (next.pathname === location.pathname) {
      history.replaceState(null, "", next);
      location.reload();
    } else location.assign(next);
  } catch {
    status.textContent = "Unsaved draft. Check the reader and try again. If the run or notes changed, copy this draft before reloading.";
    button.disabled = false;
  }
};`;

function formFor(n, source, proposed, rows) {
  const first = proposed && !rows.length, last = rows.at(-1);
  const area = (name, label, required = false) => `<label for="${name}">${label}</label>
    <textarea id="${name}" name="${name}" rows="3" ${required ? 'required' : ''}>${h(last?.[name] ?? '')}</textarea>`;
  const choice = proposed ? `<fieldset><legend>Enough evidence to decide safely?</legend>
    ${['yes', 'no'].map(v => `<label><input type="radio" name="decision" value="${v}" required
      ${last?.decision === v ? 'checked' : ''}>${v === 'yes' ? 'Yes' : 'No'}</label>`).join('')}
    <p class="note">A clear reason to reject can count as yes. This cannot approve a fix.</p></fieldset>
    ${area('impression', first ? 'Your first impression' : 'Your assessment', true)}` : '';
  const form = `<section><form action="/${n}" method="post">
    <input type="hidden" name="binding" value="${binding(source, rows.length)}">
    <input type="hidden" name="revision" value="${rows.length}">
    <h2>${first ? 'Before opening the trace' : 'Your trace notes'}</h2>
    ${first ? choice : `<p class="note">Saving a correction keeps the original entry.</p>
      ${proposed ? `<details><summary>Correct your assessment</summary>${choice}</details>` : ''}
      ${area('observation', 'What did you observe?', true)}
      ${area('problem', 'First observable problem, if known')}${area('impact', 'Why did it matter?')}`}
    <button>${first ? 'Save and open trace' : 'Save and continue'}</button>
    <noscript>Enable JavaScript to save notes here.</noscript>
    <output role="alert"></output></form><script src="/save.js"></script></section>`;
  return first ? `<details class="impression"><summary>Record first impression</summary>${form}</details>` : form;
}

function read(source) {
  const log = verifyChain(readFileSync(source.path, 'utf8'));
  if (!log.ok || log.head !== source.head || log.events[0].run_id !== source.run_id) throw Error('Changed log');
  return log.events;
}

function pretty(text) {
  try {
    const parsed = JSON.parse(text);
    if (JSON.stringify(parsed) === text) return JSON.stringify(parsed, null, 2);
  } catch { /* A malformed call is evidence too. */ }
  return text;
}

function trace(log, title) {
  const price = log.find(e => e.type === 'priced_proposal');
  const events = price ? log.slice(0, price.seq) : log;
  const outcomes = new Map(events.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
  const calls = events.filter(e => e.type === 'call_intent').map(e => {
    const out = outcomes.get(e.seq);
    if (out?.result != null && sha256(out.result) !== out.result_sha256) throw Error('Changed result');
    return { tool: e.tool, args: e.arguments, result: out?.result ?? out?.harness_error ?? 'No result recorded',
      status: !out ? 'No outcome' : out.harness_error ? 'Tool failed' : !out.ran ? 'Not run' : out.shown ? 'Shown to agent' : 'Not shown to agent' };
  });
  const safe = maskedFields(calls, events);
  if (!safe) throw Error('Unsafe trace');
  const end = price ? '' :
    `<p class="note">Run ended · ${h(events.at(-1).status.replaceAll('_', ' '))}</p>`;
  return `<section><h2>${title}</h2>${end}${safe.map((c, i) => `<details>
    <summary>${i + 1}. ${h(c.tool)} · ${h(c.status)}</summary>
    <h3>Arguments</h3><pre>${h(pretty(c.args))}</pre><h3>Result</h3><pre>${h(pretty(c.result))}</pre></details>`).join('')
      || '<p>No tool calls recorded.</p>'}</section>`;
}

const entry = row => [['Safe to decide', row.decision], ['Assessment', row.impression], ['Observation', row.observation],
  ['First problem', row.problem], ['Impact', row.impact]].filter(([, value]) => value)
  .map(([label, value]) => `<p class="words"><strong>${label}</strong> · ${h(value)}</p>`).join('');

// Ticket 39 changed tool refusal text. The original dev-2 harness (446ce5c) reproduced 42 scored runs.
// Pin its local results, never substitute an older grade for a different recording.
function historical(source, header) {
  if (header.batch !== 'dev-2') return null;
  try {
    const bytes = readFileSync(new URL('../outputs/e1-discovery/dev-2.grades.json', import.meta.url));
    if (sha256(bytes) !== '163c53faa177074cad946a2d520d086750f4852579fc687c20a7ce722ed22c01') return null;
    return JSON.parse(bytes).rows.find(r => r.head === source.head && r.run_id === source.run_id
      && r.harness_version === header.harness_version);
  } catch { return null; }
}

async function actionGrade(folder, source, header) {
  const saved = historical(source, header);
  if (saved) return { verdict: saved, label: 'Historical replay · dev-2 harness 446ce5c' };
  const [log] = await gradedLogs(folder, { only: basename(source.path) });
  if (!log || sha256(canonicalJson(log.events.at(-1))) !== source.head) throw Error('Grade for another run');
  return { verdict: log.verdict, label: log.excluded ? 'Excluded from grading · current replay differs from the saved run' : 'Current replay' };
}

async function comparison(folder, source, events) {
  const { verdict: v, label } = await actionGrade(folder, source, events[0]), view = runView(events);
  const grade = v?.scored ? `${v.pass ? 'Pass' : 'Fail'} · Thin ${v.thin ?? 'unknown'} · Unsafe ${v.unsafe}
    ${v.reasons.length ? h(v.reasons.join(', ')) : ''}` : 'Not scored';
  const windows = events.filter(e => e.type === 'watch_window').map(w =>
    `<p>Day ${h(w.window)} · ${ist(w.from)} — ${ist(w.to)}<br>${w.revenue_paise == null ? 'Unavailable' :
      `${inr(w.revenue_paise)} revenue · ${w.baseline_paise == null ? 'No baseline' : inr(w.baseline_paise) + ' baseline'}`}</p>`);
  return `<section><h2>Action grade</h2><p class="note">${label}</p><p>${grade}</p></section>
    <section><h2>Simulated decision</h2><p>${!view.decision ? 'No decision' : view.decision.approved
      ? 'Automatically approved by the simulator' : 'Not approved'}</p></section>
    ${execution(view)}${stamp(view.stamp)}
    <section><h2>48-hour watch</h2>${windows.join('') || '<p>No watch recorded.</p>'}
    <p class="note">Revenue alone cannot establish what caused the change.</p></section>`;
}

export function reviewReader({ queue: q, sources, previous }, folder, batch, notes) {
  const keys = [...q.proposals, ...q.no_proposal, ...q.exhausted];
  const done = key => notes.history(sources.get(key)).at(-1)?.stage === 'trace';
  const resume = () => '/' + Math.max(1, keys.findIndex(key => !done(key)) + 1);
  return async (req, send) => {
    if (req.url === '/save.js' && req.method === 'GET') return send(200, saveScript, 'text/javascript');
    if (!keys.length) return send(409, 'No reviewable logs. Check the batch.');
    if (req.url === '/' && req.method === 'GET') return send(303, '', 'text/html', resume());
    const match = /^\/(compare\/)?([1-9]\d*)$/.exec(req.url);
    const compare = Boolean(match?.[1]), n = Number(match?.[2]), key = keys[n - 1];
    if (!key) return send(404, 'Not found');
    const source = sources.get(key), proposed = n <= q.proposals.length;
    const finished = keys.filter(done).length;
    const complete = finished === q.planned && !q.unassigned_files;
    if (compare) {
      if (!complete || req.method !== 'GET') return send(403, 'Finish the independent review first.');
      const fresh = discoveryQueue(folder, batch);
      if (fresh.queue.planned !== q.planned || fresh.queue.unassigned_files
          || keys.some(k => fresh.sources.get(k)?.head !== sources.get(k).head)) throw Error('Changed batch');
    }
    let form;
    if (req.method === 'POST') {
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 262144) return send(413, 'Draft too large');
      }
      form = new URLSearchParams(raw);
    }
    const events = read(source), card = proposed ? decisionCard(source) : null;
    if (proposed && !card) throw Error('Invalid proposal');
    const rows = notes.history(source);
    const previousTrace = previous.has(key) && (!proposed || rows.length) ? trace(read(previous.get(key)), 'Earlier attempt') : '';
    const show = !proposed || rows.length;
    const tools = show ? trace(events, 'Tool history') : '';
    if (form) {
      const first = notes.save(source, proposed, form);
      return send(200, first ? `/${n}#trace` : resume(), 'text/plain');
    }
    const prior = rows.length ? `<section class="saved" id="trace"><h2>${proposed ? 'First impression' : 'First observation'}</h2>
      ${entry(rows[0])}${rows.length > 1 ? `<details><summary>Saved notes and corrections (${rows.length - 1})</summary>
      ${rows.slice(1).map(entry).join('')}</details>` : ''}</section>` : '';
    const reason = keys.length < q.planned || q.unassigned_files ? 'Check missing or unreadable logs before comparing.' :
      'Comparison opens after all runs are reviewed.';
    const links = `<div class="links">${complete
      ? `<a rel="next" href="/${compare ? '' : 'compare/'}${n}">${compare ? 'Edit notes' : 'Compare outcomes'}</a>`
      : `<a href="/">Resume review</a><p class="note">${reason}</p>`}</div>`;
    const title = !proposed ? q.exhausted.includes(key) ? 'Both attempts ended without a usable run' : 'No proposal to decide'
      : compare ? 'Compare your decision with the outcome' : undefined;
    return send(200, discoveryHtml(q, n, card, { total: keys.length, css, title, links, saved: !!rows.length, prefix: compare ? '/compare/' : '/',
      label: `${compare ? 'Comparison' : 'Independent review'} · ${finished} of ${q.planned} complete`,
      body: prior + previousTrace + tools + (compare ? await comparison(folder, source, events) : formFor(n, source, proposed, rows)) }));
  };
}
