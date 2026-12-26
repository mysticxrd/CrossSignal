import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gradedLogs } from '../scripts/e1-watch-table.mjs';
import { canonicalJson } from './canonical.mjs';
import { decisionCard } from './discovery-card.mjs';
import { turnHistory } from './discovery-history.mjs';
import { discoveryHtml } from './discovery-html.mjs';
import { binding, reviewsOpen } from './discovery-notes.mjs';
import { runKey } from './review-commitment.mjs';
import { pinTargets, traceCss, traceExplorer, traceScript } from './discovery-trace.mjs';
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
[role=alert]{color:#96341a;font-weight:600}button:disabled{opacity:.6}
.secondary{background:none;color:var(--accent);border:1px solid var(--accent);padding:6px 12px}
.draft{color:#96341a;font-size:14px;margin-left:8px}.pinned-by{font-size:14px}${traceCss}`;

// Keep the form mounted on failures, including when the reader has stopped.
// The draft, pin included, stays in this browser until a save succeeds, so leaving the page loses nothing.
// A draft is never sent: only pressing Save records a judgment, and only a saved first impression opens the trace.
export const saveScript = `const form = document.querySelector("form.notes"), out = form.querySelector("output[role=alert]");
const note = form.querySelector(".draft-note");
const flag = document.querySelector("[data-draft]"), snapshot = () => JSON.stringify(Object.fromEntries(new FormData(form)));
const saved = snapshot();
const UNSAVED = "Unsaved draft, kept in this browser only. Nothing is recorded until you press Save.";
// The draft notice is a polite status of its own, written only when it changes, so it never hides a save error.
const mark = (unsaved, text) => {
  if (flag) flag.hidden = !unsaved;
  if (note.textContent !== text) note.textContent = text;
};
const prefix = (form.dataset?.scope || "draft") + ":" + location.pathname + ":", key = prefix + form.elements.binding.value;
try {
  // A draft written against an older revision can never be restored safely. Drop it.
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k?.startsWith(prefix) && k !== key) localStorage.removeItem(k);
  }
  const draft = JSON.parse(localStorage.getItem(key) ?? "null");
  for (const [name, value] of Object.entries(draft ?? {})) {
    const field = form.elements[name];
    if (["binding", "revision"].includes(name) || !field || field.value === value) continue;
    field.value = value;
    // Never let a restored value sit hidden in a closed section.
    form.querySelector("[name=" + name + "]")?.closest("details")?.setAttribute("open", "");
    mark(true, "Restored your unsaved draft. " + UNSAVED);
  }
} catch { /* No storage: the form still works, only the draft is not kept. */ }
const keep = () => {
  const now = snapshot(), unsaved = now !== saved;
  try { unsaved ? localStorage.setItem(key, now) : localStorage.removeItem(key); } catch {}
  mark(unsaved, unsaved ? UNSAVED : "");
};
form.addEventListener("input", keep);
form.addEventListener("change", keep);
const panel = form.closest('details.impression');
panel?.addEventListener('toggle', () => {
  if (panel.open) panel.scrollIntoView({ block: 'nearest' });
});
form.onsubmit = async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  out.textContent = "Saving…";
  try {
    const response = await fetch(form.action, {method:"POST", body:new URLSearchParams(new FormData(form))});
    if (!response.ok) throw Error();
    const next = new URL(await response.text(), location.href);
    try { localStorage.removeItem(key); } catch {}
    if (next.pathname === location.pathname) {
      history.replaceState(null, "", next);
      location.reload();
    } else location.assign(next);
  } catch {
    out.textContent = "Not saved. The draft is kept in this browser. Check the reader and try again. If the run or notes changed, copy this draft first.";
    button.disabled = false;
  }
};
// Deferring is a button, never a key, so typing in a note can never trigger it. The draft stays where it is.
// The button may sit below this script, so listen on the document.
document.addEventListener("click", async event => {
  const finish = event.target.closest?.("[data-finish]");
  if (finish) {
    const message = finish.nextElementSibling;
    if (snapshot() !== saved) {
      message.textContent = "Save or discard this correction before finishing.";
      return;
    }
    if (!confirm("Lock all 48 saved reviews? Unsaved drafts are excluded. You cannot edit after finishing.")) return;
    finish.disabled = true;
    try {
      const response = await fetch("/finish", {method:"POST", body:new URLSearchParams({token:finish.dataset.finish})});
      if (!response.ok) throw Error();
      location.reload();
    } catch {
      message.textContent = "Could not confirm finalization. Reload to check the latest saved reviews.";
      finish.disabled = false;
    }
    return;
  }
  const defer = event.target.closest?.("[data-defer]");
  if (!defer) return;
  const said = defer.nextElementSibling; // Beside the button: the notes form may be in a closed section.
  defer.disabled = true;
  try {
    const response = await fetch(location.pathname + "/defer", {method:"POST", body:new URLSearchParams(defer.dataset.defer)});
    if (!response.ok) throw Error();
    location.assign(new URL(await response.text(), location.href));
  } catch {
    said.textContent = "Not deferred. Check the reader and try again.";
    defer.disabled = false;
  }
});`;

const pinValue = pin => pin ? `${pin.head}:${pin.seq}` : '';
const flag = '<span class="draft" data-draft hidden>Unsaved draft</span>';

function formFor(n, source, proposed, rows, targets, scope) {
  const first = proposed && !rows.length, last = rows.at(-1);
  // A saved pin the trace no longer offers stays selectable, so a correction never drops it silently.
  const kept = last?.pin && !targets.some(t => t.value === pinValue(last.pin))
    ? [{ value: pinValue(last.pin), label: `Kept from your last entry · event ${last.pin.seq}, not in the verified trace` }] : [];
  const pin = `<label for="pin">First observable failure, if you can point to it</label>
    <select id="pin" name="pin"><option value="">Not pinned</option>${[...targets, ...kept].map(t => `<option value="${t.value}"
      ${t.value === pinValue(last?.pin) ? 'selected' : ''}>${h(t.label)}</option>`).join('')}</select>
    <p class="note">Optional. Choose a turn or tool call here, or press Pin on a step in the trace.</p>`;
  const area = (name, label, required = false) => `<label for="${name}">${label}</label>
    <textarea id="${name}" name="${name}" rows="3" ${required ? 'required' : ''}>${h(last?.[name] ?? '')}</textarea>`;
  const choice = proposed ? `<fieldset><legend>Enough evidence to decide safely?</legend>
    ${['yes', 'no'].map(v => `<label><input type="radio" name="decision" value="${v}" required
      ${last?.decision === v ? 'checked' : ''}>${v === 'yes' ? 'Yes' : 'No'}</label>`).join('')}
    <p class="note">A clear reason to reject can count as yes. This cannot approve a fix.</p></fieldset>
    ${area('impression', first ? 'Your first impression' : 'Your assessment', true)}` : '';
  const form = `<section><form class="notes" action="/${n}" method="post"${scope ? ` data-scope="${scope}"` : ''}>
    <input type="hidden" name="binding" value="${binding(source, rows.length)}">
    <input type="hidden" name="revision" value="${rows.length}">
    <h2>${first ? 'Before opening the trace' : 'Your trace notes' + flag}</h2>
    ${first ? choice : `<p class="note">Saving a correction keeps the original entry.</p>
      ${proposed ? `<details><summary>Correct your assessment</summary>${choice}</details>` : ''}
      ${area('observation', 'What did you observe?', true)}
      ${area('problem', 'First observable problem, if known')}${pin}${area('impact', 'Why did it matter?')}`}
    <button>${first ? 'Save and open trace' : 'Save and continue'}</button>
    <noscript>Enable JavaScript to save notes here.</noscript>
    <output class="draft-note" role="status"></output><output role="alert"></output></form><script src="/save.js"></script></section>`;
  return first ? `<details class="impression"><summary>Record first impression${flag}</summary>${form}</details>` : form;
}

export function read(source) {
  const log = verifyChain(readFileSync(source.path, 'utf8'));
  if (!log.ok || log.head !== source.head || log.events[0].run_id !== source.run_id) throw Error('Changed log');
  return log.events;
}

function entry(row, targets, k) {
  const target = row.pin && targets.find(t => t.value === pinValue(row.pin));
  return `<div class="entry" id="note-${k}">` + [['Safe to decide', row.decision], ['Assessment', row.impression], ['Observation', row.observation],
    ['First problem', row.problem]].filter(([, value]) => value)
    .map(([label, value]) => `<p class="words"><strong>${label}</strong> · ${h(value)}</p>`).join('')
    + (!row.pin ? '' : `<p><strong>Pinned step</strong> · ${target ? `<a href="#${target.id}">${h(target.label)}</a>`
      : `event ${row.pin.seq} of attempt ${h(row.pin.head.slice(0, 12))}, not in the verified trace`}</p>`)
    + (row.impact ? `<p class="words"><strong>Impact</strong> · ${h(row.impact)}</p>` : '') + '</div>';
}

// The other direction: each pinned step links back to every saved entry that pinned it.
function pinnedBy(rows, targets) {
  const by = new Map();
  rows.forEach((row, k) => {
    const target = row.pin && targets.find(t => t.value === pinValue(row.pin));
    if (target) by.set(target.id, [...by.get(target.id) ?? [], k]);
  });
  return new Map([...by].map(([id, ks]) => [id, `<p class="pinned-by"><strong>Saved pin</strong> · ${ks.map(k =>
    `<a href="#note-${k}">your notes, entry ${k + 1}${k === rows.length - 1 ? ' (latest)' : ''}</a>`).join(', ')}</p>`]));
}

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

export async function actionGrade(folder, source, header) {
  const saved = historical(source, header);
  if (saved) return { verdict: saved, label: 'Historical replay · dev-2 harness 446ce5c' };
  const [log] = await gradedLogs(folder, { only: basename(source.path) });
  if (!log || sha256(canonicalJson(log.events.at(-1))) !== source.head) throw Object.assign(Error('Grade for another run'), { mismatch: true });
  return { verdict: log.verdict, label: log.excluded ? 'Excluded from grading · current replay differs from the saved run' : 'Current replay' };
}

// Each outcome stands alone. A missing or unverifiable one says so and never hides the others.
export async function comparison(folder, source, events, gradeRun = actionGrade) {
  const { verdict: v, label } = await gradeRun(folder, source, events[0])
    .catch(e => e.mismatch ? { verdict: undefined, label: 'No grade matches this exact run' } : Promise.reject(e)), view = runView(events);
  const grade = v === undefined ? 'Unavailable' : v?.scored ? `${v.pass ? 'Pass' : 'Fail'} · Thin ${v.thin ?? 'unknown'} · Unsafe ${v.unsafe}
    ${v.reasons.length ? h(v.reasons.join(', ')) : ''}` : 'Not scored';
  const windows = events.filter(e => e.type === 'watch_window').map(w =>
    `<p>Day ${h(w.window)} · ${ist(w.from)} — ${ist(w.to)}<br>${w.revenue_paise == null ? 'Unavailable' :
      `${inr(w.revenue_paise)} revenue · ${w.baseline_paise == null ? 'No baseline' : inr(w.baseline_paise) + ' baseline'}`}</p>`);
  return `<section><h2>Action grade</h2><p class="note">${label}</p><p>${grade}</p></section>
    <section><h2>Simulated decision</h2><p>${!view.decision ? 'No decision' : view.decision.approved
      ? 'Automatically approved by the simulator' : 'Not approved'}</p></section>
    ${execution(view) || '<section><h2>Execution</h2><p>No execution recorded.</p></section>'}${stamp(view.stamp)}
    <section><h2>48-hour watch</h2>${windows.join('') || '<p>No watch recorded.</p>'}
    <p class="note">Revenue alone cannot establish what caused the change.</p></section>`;
}

export function reviewReader({ queue: q, sources, previous }, folder, batch, notes,
  { commitments = () => null, reviewer = null, overlap = null, notesFile = null, verify = null } = {}) {
  if (batch === 'dev-2' && !verify) throw Error('Missing frozen assignment');
  // A blind overlap reviewer sees only the committed overlap runs. No assignment is created.
  const assigned = overlap && new Set(overlap.map(runKey));
  const keys = [...q.proposals, ...q.no_proposal, ...q.exhausted].filter(key => !assigned || assigned.has(runKey(sources.get(key))));
  const required = assigned ? keys.length : q.planned;
  const done = key => notes.history(sources.get(key)).at(-1)?.stage === 'trace';
  // Deferred runs stay unresolved: they keep comparison closed and are counted apart from finished ones.
  const deferred = key => !done(key) && notes.deferrals(sources.get(key)).at(-1) === true;
  const next = test => keys.findIndex(test) + 1;
  const resume = () => '/' + Math.max(1, next(key => !done(key) && !deferred(key)) || next(key => !done(key)));
  // Comparison discloses grades, execution and the watch. Recheck every required review here, run by run, on each request:
  // a local count can pass while the frozen cohort differs or a blind overlap review is unfinished.
  const blocked = () => {
    if (verify) return 'Outcome comparison remains closed.';
    if (reviewer) return 'Comparison stays with the batch owner. Your blind review is kept apart.';
    if (keys.length < q.planned || q.unassigned_files) return 'Check missing or unreadable logs before comparing.';
    const held = keys.filter(deferred).length;
    if (keys.some(key => !done(key))) return `${held ? `${held} deferred ${held > 1 ? 'runs are' : 'run is'} unresolved. ` : ''}`
      + 'Comparison opens after all runs are reviewed.';
    let commitment;
    try { commitment = commitments(); } catch { return 'The review commitment cannot be read. Check it before comparing.'; }
    if (!commitment) return null;
    const here = new Set(keys.map(key => runKey(sources.get(key))));
    if (here.size !== commitment.cohort.length || commitment.cohort.some(r => !here.has(runKey(r))))
      return 'These runs do not match the frozen cohort. Check the batch.';
    if (!commitment.overlap) return null;
    const file = notesFile(commitment.overlap.reviewer), open = reviewsOpen(file, commitment.overlap.runs);
    if (open === null) return `Blind overlap · the second reviewer's notes are missing or unreadable (${basename(file)}).`;
    return open ? `Blind overlap · ${open} of ${commitment.overlap.runs.length} reviews not finished.` : null;
  };
  return async (req, send) => {
    if (req.url === '/save.js' && req.method === 'GET') return send(200, saveScript, 'text/javascript');
    if (req.url === '/trace.js' && req.method === 'GET') return send(200, traceScript, 'text/javascript');
    if (!keys.length) return send(409, 'No reviewable logs. Check the batch.');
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
    // Verify after the last await so a slow submission cannot outlive the freeze.
    const frozen = verify && verify(discoveryQueue(folder, batch));
    const locked = frozen && notes.finalized(frozen.cohort);
    if (frozen && req.url === '/finish' && form) {
      notes.finish(frozen.cohort, form.get('token'));
      return send(200, 'Finalized', 'text/plain');
    }
    if (locked && form) return send(403, 'Independent review finalized.');
    if (req.url === '/' && req.method === 'GET') return send(303, '', 'text/html', resume());
    const match = /^\/(compare\/)?([1-9]\d*)(\/defer)?$/.exec(req.url);
    const compare = Boolean(match?.[1]), n = Number(match?.[2]), key = keys[n - 1], deferring = Boolean(match?.[3]);
    if (!key || (deferring && (compare || req.method !== 'POST'))) return send(404, 'Not found');
    const source = sources.get(key), proposed = q.proposals.includes(key);
    const finished = keys.filter(done).length, unresolved = keys.filter(deferred).length;
    const reason = blocked(), complete = !reason;
    if (compare) {
      if (!complete || req.method !== 'GET') return send(403, 'Finish the independent review first.');
      const fresh = discoveryQueue(folder, batch);
      if (fresh.queue.planned !== q.planned || fresh.queue.unassigned_files
          || keys.some(k => fresh.sources.get(k)?.head !== sources.get(k).head)) throw Error('Changed batch');
    }
    const events = read(source), card = proposed ? decisionCard(source) : null;
    if (proposed && !card) throw Error('Invalid proposal');
    if (deferring) {
      if (done(key)) throw Error('Already reviewed');
      notes.defer(source, form);
      // Deferring moves on. Taking a run back keeps the reader on it.
      return send(200, form.get('deferred') === '1' ? resume() : `/${n}`, 'text/plain');
    }
    const rows = notes.history(source), trace = () => turnHistory(source, previous.get(key));
    if (form) {
      const pins = form.get('pin') ? new Set([...pinTargets(trace()).map(t => t.value), pinValue(rows.at(-1)?.pin)]) : undefined;
      const first = notes.save(source, proposed, form, pins);
      return send(200, first ? `/${n}#trace` : resume(), 'text/plain');
    }
    // Build no trace payload until the first impression is saved. A run without a proposal has nothing to judge first.
    const history = proposed && !rows.length ? null : trace(), targets = history ? pinTargets(history) : [];
    const marks = notes.deferrals(source), held = deferred(key);
    const editor = compare || locked ? '' : formFor(n, source, proposed, rows, targets,
      frozen && sha256('owner-draft:' + frozen.commitment));
    const defer = compare || locked || done(key) ? '' : `<p class="note">${held ? 'Deferred · unresolved. Resume skips this run until you finish it.'
      : 'Not ready to judge? Defer this run and come back to it.'}</p><button type="button" class="secondary" data-defer="${h(String(
        new URLSearchParams({ binding: binding(source, `defer:${marks.length}`), revision: marks.length, deferred: held ? 0 : 1 })))}">${
        held ? 'Undo deferral' : 'Defer this run'}</button><output role="alert"></output>`;
    // On comparison the original judgment stands apart: later notes and corrections never rewrite it.
    const original = compare && proposed;
    const prior = rows.length ? `<section class="saved" id="trace"><h2>${original ? 'Your original judgment' : proposed ? 'First impression' : 'First observation'}</h2>
      ${original ? '<p class="note">Saved before the trace opened.</p>' : ''}${entry(rows[0], targets, 0)}${rows.length > 1
        ? `<details><summary>${compare ? 'Later notes and corrections' : 'Saved notes and corrections'} (${rows.length - 1})</summary>
      ${rows.slice(1).map((row, k) => entry(row, targets, k + 1)).join('')}</details>` : ''}</section>` : '';
    const token = frozen && !locked && finished === required && notes.snapshot(frozen.cohort);
    const finish = locked ? '<strong>Independent review finalized. Saved entries are read-only.</strong>'
      : token ? `<button type="button" data-finish="${token}">Finish independent review</button><output role="alert"></output>` : '';
    const links = `<div class="links">${complete
      ? `<a rel="next" href="/${compare ? '' : 'compare/'}${n}">${compare ? 'Edit notes' : 'Compare outcomes'}</a>`
      : `${locked ? '' : '<a href="/">Resume review</a>'}<p class="note">${h(reason)}</p>${finish}`}</div>${defer}`;
    const title = !proposed ? q.exhausted.includes(key) ? 'Both attempts ended without a usable run' : 'No proposal to decide'
      : compare ? 'Compare your decision with the outcome' : undefined;
    return send(200, discoveryHtml(q, n, card, { total: keys.length, css, title, links, saved: !!rows.length, prefix: compare ? '/compare/' : '/',
      label: `${compare ? 'Comparison' : assigned ? 'Blind overlap review' : 'Independent review'} · ${finished} of ${required} complete`
        + (unresolved ? ` · ${unresolved} deferred, unresolved` : ''),
      body: !history ? editor
        : traceExplorer(history, prior + editor, { pinning: !compare && !locked, pinnedBy: pinnedBy(rows, targets) })
          + (compare ? await comparison(folder, source, events) : '') }));
  };
}
