// The owner's review page for one investigation: the proposal or trace on the left, the questions on the
// right. It is separate from the independent-review reader and from the merchant's pages. It reuses their read-only
// card and evidence, and it writes only to the judgment store.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { decisionCard } from './discovery-card.mjs';
import { turnHistory } from './discovery-history.mjs';
import { discoveryHtml } from './discovery-html.mjs';
import { binding } from './discovery-notes.mjs';
import { pinTargets, traceCss, traceExplorer, traceScript } from './discovery-trace.mjs';
import { judgmentBinding } from './judgment-store.mjs';
import { merchantEvidence } from './merchant-evidence.mjs';
import { EXPLORER_CSS, explorerHtml } from './merchant-explorer.mjs';
import { questionsFor } from './owner-judgment.mjs';
import { adjudicated } from './reviewer-comparison.mjs';
import { sheetLabels } from './sheet-labels.mjs';
import { TEMPLATE } from './view-card.mjs';
import { escapeHtml as h } from './view-html.mjs';

const MODULES = new Map(['adjudication.mjs', 'judgment-panel-client.mjs', 'merchant-explorer-client.mjs', 'sheet-labels.mjs']
  .map(name => ['/' + name, readFileSync(new URL(name, import.meta.url), 'utf8')]));
MODULES.set('/trace.js', traceScript);
const ANSWER = { resolved: 'Resolved', unresolved: 'Unresolved', yes: 'Yes', partly: 'Partly', no: 'No', unsure: 'Unsure', safe: 'Safe', checks: 'Needs checks', unsafe: 'Unsafe', undecided: 'Undecided' };
const STAGE = { provisional: 'Saved for now', final: 'Final judgment saved', correction: 'Correction saved' };

// Two columns only when both stay readable with the 420px evidence panel open beside them.
const css = `${traceCss}
main{max-width:700px;padding-top:18px}article{margin-top:18px}.evidence{margin-top:26px}#saved{margin:0 0 14px}
.recording{grid-column:1/-1;margin-top:18px}.recording>summary{font-weight:650}
.recording .explorer{width:100%;margin:16px 0}.recording .explorer:not(.tabbed){grid-template-columns:minmax(150px,1fr) minmax(0,3fr) minmax(90px,.6fr)}
.explorer pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px;overflow:auto}
.tabs button{font:inherit;min-height:44px;padding:8px 14px;border-radius:7px;cursor:pointer}
.pair{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));overflow-wrap:anywhere}
.pair>.opinion{min-width:0}.pair .note{white-space:pre-wrap}
.opinion{border-top:1px solid var(--rule);margin-top:12px;padding:8px 0}.opinion summary{cursor:pointer;font-weight:650}
.opinion .words{white-space:pre-wrap}.opinion span:focus{background:#dcf3ec}.origin{font-weight:600;color:var(--accent)}
.finding label{display:block;clear:both;margin-top:8px;font-size:14px}
.finding select{min-width:0;max-width:100%;flex:1;font:inherit;color:inherit;background:white;border:1px solid #71878d;border-radius:7px;padding:6px;min-height:44px}
.finding .pick{display:flex;gap:6px;margin-top:4px}.finding button{font-size:14px;padding:6px 10px}
.judgment h2{margin-bottom:8px}.judgment fieldset{border:0;border-top:1px solid var(--rule);margin:0;padding:16px 0 12px;min-width:0}
.judgment legend{float:left;width:100%;padding:0;margin-bottom:6px;font-weight:650}.judgment legend small{display:block}.answers{clear:both;display:flex;flex-wrap:wrap;gap:0 20px}
.answers label{display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer}.answers input{width:20px;height:20px;margin:0;accent-color:var(--accent)}
.judgment textarea{display:block;width:100%;margin-top:4px;padding:10px;border:1px solid #71878d;border-radius:7px;font:inherit;color:inherit}
.from{margin:4px 0 0;clear:both}.from:empty{display:none}.sheet{margin:12px 0}.sheet summary{cursor:pointer}.sheet .words{white-space:pre-wrap}
.why{display:block;margin-top:6px;font-size:14px}.need,.judgment [role=alert]{color:#96341a;font-weight:600}.need{margin:6px 0 0}
.judgment [hidden]{display:none}.summary:not(:empty){margin:8px 0 16px;padding:14px 18px;border:1px solid var(--rule);border-radius:9px}
.summary h3{margin:0 0 6px}.summary h4{margin:10px 0 0;font-size:14px}.summary ul{margin-top:2px}
.judgment button,.evidence button{min-height:44px;padding:8px 16px;border:1px solid var(--accent);border-radius:7px;background:#fff;color:var(--accent);font:inherit;font-weight:600;text-align:left;cursor:pointer}
.judgment button.main{background:var(--accent);color:#fff}.buttons,.evidence div{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px}
@media(min-width:1180px){main,header{max-width:1240px}main{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);grid-template-rows:auto auto 1fr auto;column-gap:44px}
main>.eyebrow,main>footer{grid-column:1/-1}article,.evidence{grid-column:1}
.judgment{grid-column:2;grid-row:2/4;align-self:start;position:sticky;top:0;max-height:100vh;overflow:auto;margin-top:12px;padding:6px}}${EXPLORER_CSS}
.evidence-body dd{font-size:15px;font-weight:400;letter-spacing:0}`;

const withoutCardCss = `${css}
main{display:block;max-width:1240px}.notes .judgment{position:static;max-height:none;margin:0}
@media(min-width:961px){.explorer{grid-template-columns:minmax(200px,1fr) minmax(0,1.6fr) minmax(320px,1.4fr)}}`;

// The card's own words for each action, so a question names what the owner sees on the left.
function actionNames(card) {
  return card.targets.map(({ type, order_ids: { length }, template }, i) => {
    const orders = `${length} ${length === 1 ? 'order' : 'orders'}`;
    return { capture_payments: `Payments captured on ${orders}`, mark_orders_paid: `${orders} marked paid`,
      notify: `Customers of ${orders} sent “${TEMPLATE[template] ?? template}” (simulated, masked)` }[type] ?? card.effects[i];
  });
}

const PLACE = { cause: 'Cause named', summary: 'Main explanation', cause_note: 'Note on the cause' };
const claimName = c => c.kind === 'record' ? c.ref : c.kind === 'figure' ? `Figure: ${c.text ?? 'not confirmed by code'}`
  : PLACE[c.id] ?? c.id.replace('side_finding:', 'Side finding ');
const evidenceButtons = evidence => `<section class="evidence"><h2>Check the evidence</h2>${evidence.status === 'ready'
  ? `<div>${evidence.claims.map(c => `<button type="button" data-open="${h(c.id)}">${h(claimName(c))}</button>`).join('')}</div>`
  : '<p>Evidence withheld</p>'}</section>`;

function question({ id, text, answers }, action, saved = { answer: null, note: '' }, labelled) {
  const why = id === 'approve' ? 'Why? Needed only if nothing above explains it' : 'Why? A few words';
  return `<fieldset data-question="${id}" data-clear="${answers[0]}"${action ? ` data-action="${h(action.name)}"` : ''} aria-describedby="${id}_need">
<legend>${action ? `<small>${h(action.place)} · ${h(action.name)}</small>` : ''}${h(text)}</legend>
<div class="answers">${answers.map(a => `<label><input type="radio" name="${id}" value="${a}"${saved.answer === a ? ' checked' : ''}>${ANSWER[a]}</label>`).join('')}</div>
<label class="why"${saved.note || ![null, answers[0]].includes(saved.answer) ? '' : ' hidden'}>${why}<textarea name="${id}_note" rows="2" aria-describedby="${id}_need">
${h(saved.note)}</textarea></label>${labelled ? '<p class="note from"></p>' : ''}<p class="need" id="${id}_need" hidden></p></fieldset>`;
}

// The same order number or turn can occur in two investigations. Bind each choice to this run and
// log head, including the original attempt head for steps before a restart. Keep raw heads off the page.
export function evidenceTargets(source, evidence, trace) {
  const targets = new Map();
  for (const { id } of evidence?.records ?? []) {
    const claim = 'record:' + id;
    targets.set(binding(source, claim), { claim, label: id });
  }
  for (const { value, id, label } of pinTargets(trace))
    targets.set(binding(source, 'step:' + value), { step: id, label });
  return targets;
}

// Only the fictional host supplies these inputs. Permission is separate from the owner's
// click and binds the ordered original words and attribution to one verified investigation.
export const opinionPermission = (source, opinions) => binding(source, ['opinions', opinions]);

function permitted(source, entry) {
  if (!entry) return null;
  const { opinions, permission } = entry;
  if (!Array.isArray(opinions) || !opinions.length || opinions.some(o =>
    !o || typeof o.id !== 'string' || !o.id.trim() || typeof o.words !== 'string' || !o.words.trim()
    || !(o.reviewer === null || typeof o.reviewer === 'string' && o.reviewer.trim()))) return null;
  if (new Set(opinions.map(o => o.id)).size !== opinions.length || opinionPermission(source, opinions) !== permission) return null;
  return { opinions, receipt: JSON.stringify({ permission, ids: opinions.map(o => o.id) }) };
}

// What a comparison's reveal records: the frozen reviews and the exact words shown for this run.
export const comparisonReceipt = (source, { opinions, digest }) =>
  JSON.stringify({ digest, permission: opinionPermission(source, opinions) });
export const pairQuestion = { id: 'pair', text: 'Can you resolve this pair of reviews?', answers: ['resolved', 'unresolved'] };

// Addresses include the approved words, their position, and this run. Never accept a
// matching text fragment, reviewer name, or array index supplied by the browser alone.
export function findingSources(source, reveal, allowed, history) {
  const passages = new Map(), earlier = new Map();
  if (reveal && allowed?.receipt === reveal.opinions) {
    for (const [i, o] of allowed.opinions.entries()) {
      for (const [j, line] of o.words.split('\n').entries()) {
        if (allowed.paired && /^(Revision \d+$|Enough evidence: |Pin: )/.test(line)) continue;
        if (line.trim()) passages.set(binding(source, [allowed.receipt, o.id, j]),
          { side: o.id, id: `op-${i}-${j}`, label: `Opinion ${i + 1} · line ${j + 1} · ${line}` });
      }
    }
    if (allowed.paired) return { passages, earlier, paired: true };
    history[reveal.revision].judgment.findings.forEach((f, i) => {
      if (f.note) earlier.set(binding(source, ['before', reveal.revision, i]), f.note);
    });
  }
  return { passages, earlier };
}

function coverage(o) {
  if (!o.coverage) return '<p class="note">Evidence coverage unknown</p>';
  return '<p class="note">Pin: ' + h(o.pin ?? 'None') + '</p>' + o.coverage.map(([label, refs]) =>
    '<details><summary>' + h(label) + ' (' + refs.length + ')</summary><p class="note">' +
    h(refs.join('\n') || 'None') + '</p></details>').join('');
}

function originals(reveal, allowed) {
  if (!reveal) return '';
  if (allowed?.receipt !== reveal.opinions) return '<p>Reviewer opinions unavailable.</p>';
  return `<section aria-label="Reviewer opinions"><h2>Reviewer opinions</h2>
<p class="note">Revealed ${h(reveal.shown_at)} UTC. ${allowed.paired ? 'Both originals stay locked.' : 'Your earlier answers are saved.'}</p>
<div class="${allowed.paired ? 'pair' : ''}">${allowed.opinions.map((o, i) => `<details class="opinion"${allowed.paired ? ' open' : ''}><summary>Opinion ${i + 1} · ${h(o.reviewer ?? 'Reviewer identity uncertain')}</summary>
${allowed.paired ? coverage(o) : `<p class="note">${Array.isArray(o.evidence) ? 'Evidence available: ' + h(o.evidence.join(', ') || 'None') : 'Evidence unknown'}</p>`}
<p class="words">${o.words.split('\n').map((line, j) => `<span id="op-${i}-${j}" tabindex="-1">${h(line)}</span>`).join('\n')}</p></details>`).join('')}</div></section>`;
}

// Shown only after the reveal. The labels themselves are written by the page, and again by the server on save.
const sheetNote = ({ draft, reading }, saved) => `<p class="note">${saved ? 'This form started from your sheet.'
  : 'Filled in from your sheet. Nothing is saved until you save.'}</p>
<details class="sheet"><summary>How to read the labels</summary><p class="note words">${h(reading.replaceAll('**', ''))}</p></details>
${draft.leftOut.length ? `<p class="note">Left out, as your sheet marks: ${h(draft.leftOut.join(', '))}</p>` : ''}`;

function form(questions, card, source, history, targets, reveal, allowed, sources, complete, scope, progress, outcomes, sheet) {
  // A comparison starts with the empty row its reveal saved. That row is not a decision.
  const saves = scope ? history.slice(1) : history, sealed = scope && !reveal;
  const last = saves.at(-1), finished = last && last.stage !== 'provisional';
  // A saved judgment always wins over the sheet it started from.
  const filled = last?.judgment ?? sheet?.draft;
  const findings = (filled?.findings ?? []).map((f, i) => sheet ? { ...f, draft: last ? last.judgment.labels.findings[i].sheet : f.sheet } : f);
  const names = card ? actionNames(card) : [];
  const actions = new Map(names.map((name, i) => [`action_${i}`, { name, place: `Action ${i + 1} of ${names.length}` }]));
  const earlier = saves.length > 1 ? ` · ${saves.length - 1} earlier ${saves.length === 2 ? 'version' : 'versions'} kept` : '';
  return `<form class="judgment" autocomplete="off" aria-label="Your judgment"><h2>Your judgment</h2>${progress}
<p id="saved" class="note" tabindex="-1">${last ? `${STAGE[last.stage]} · ${last.saved_at} UTC${earlier}` : scope ? 'No decision saved yet' : 'Nothing saved yet'}</p>
${complete ? '<p role="status">All judgments are final. Review complete.</p>'
    + (outcomes ? '<p><a href="/outcomes">Outcomes and report</a> · needs your separate authorization</p>' : '') : last?.judgment.deferred ? '<p>Deferred · still needs a final judgment</p>' : ''}
${originals(reveal, allowed)}
${sheet ? sheetNote(sheet, last) : ''}
<noscript><p>Turn on JavaScript to answer. Nothing can be saved without it.</p></noscript>
<input type="hidden" name="revision" value="${history.length}"><input type="hidden" name="binding" value="${judgmentBinding(source, history.length, scope)}">
${sealed ? '' : questions.map(q => question(q, actions.get(q.id), filled?.answers[q.id], sheet)).join('\n')}
<div class="summary" aria-live="polite"></div>
<div id="findings" data-paired="${!!sources.paired}" data-passages="${h(JSON.stringify([...sources.passages]))}" data-earlier-notes="${h(JSON.stringify([...sources.earlier]))}" data-targets="${h(JSON.stringify([...targets]))}" data-saved="${h(JSON.stringify(findings))}"${sheet ? ` data-draft="${h(JSON.stringify(sheet.draft))}"` : ''}></div>
${sheet ? '<p class="note removed" role="status"></p>' : ''}
${sealed ? '' : '<button type="button" id="add-finding">Add finding</button>'}
<p class="draft note" role="status"></p><p class="error" role="alert"></p>
${sealed ? `<p class="note">Your review and the AI's are both locked. Revealing them is recorded.</p>
<button type="button" class="main" data-stage="reveal">Reveal both reviews</button></form>` : `<div class="buttons">${finished ? '<button type="button" class="main" data-stage="final">Save a correction</button>'
    : `<button type="button" data-stage="provisional">Save for now</button><button type="button" data-stage="defer">Defer and continue</button><button type="button" class="main" data-stage="final">Save final judgment</button>`}</div>
${finished || reveal ? '' : '<p class="note">Save your answers so far, including gaps, before reading other opinions.</p><button type="button" data-stage="reveal">Save and reveal reviewer opinions</button>'}</form>`}`;
}

// Reloading then shows the newer judgment and drops this draft, so these say what to do first.
const COPY = 'Copy your words before you reload this page.';
const REFUSED = { 'Answers with reveal': 'Reveal the reviews first. Answers are saved after that.',
  'Unknown source': 'Choose a source from the current reveal or remove the link.',
  'Reveal unavailable': 'Reviewer opinions are unavailable. Your answers are still on this page.',
  'Unknown evidence': 'Choose recorded evidence from this investigation or remove the link.',
  'Conflicting revision': `A newer judgment was saved from another window. ${COPY}`, 'Stale form': `This page is out of date. ${COPY}`,
  'Judgment already final': `A final judgment was saved from another window. ${COPY}` };

// Keep discoveryQueue's group with the pinned run. A restart can still end normally without a proposal.
// `sheet` is { digest, reading, drafts }: the owner's registration sheet, which fills in a comparison after its reveal.
export function judgmentPanel({ queue, sources, previous, fictionalReviews, comparison, comparisonScope, outcomes, sheet }, store) {
  const runs = ['proposals', 'no_proposal', 'exhausted'].flatMap(status => queue[status].map(key => ({ status, key })));
  // Start after the run just reviewed, wrap once, and return to deferred work last.
  const latest = key => store.history(sources.get(key)).at(-1);
  function finished(key, last = latest(key)) {
    if (comparison) return adjudicated(store, sources.get(key), comparisonScope);
    return !!last && last.stage !== 'provisional';
  }
  function next(position) {
    let deferred;
    for (let i = 0; i < runs.length; i++) {
      const index = (position + i) % runs.length;
      const last = latest(runs[index].key);
      if (!finished(runs[index].key, last)) {
        if (!last?.judgment.deferred) return '/' + (index + 1);
        deferred ??= '/' + (index + 1);
      }
    }
    return deferred;
  }
  return async (req, send) => {
    if (req.url === '/') return send(303, '', 'text/plain', next(0) ?? '/1');
    if (MODULES.has(req.url)) return send(200, MODULES.get(req.url), 'text/javascript');
    if (outcomes && req.url === '/outcomes') {
      if (req.method !== 'GET') return send(405, 'Read only', 'text/plain');
      let page;
      try { page = await outcomes(store); } catch {
        return send(403, 'Outcomes are closed. They need 12 final judgments, unchanged records and your current authorization.', 'text/plain');
      }
      return send(200, page);
    }
    const n = /^\/[1-9]\d*$/.test(req.url) ? Number(req.url.slice(1)) : 0;
    if (!runs[n - 1]) return n === 1 && !runs.length && req.method === 'GET'
      ? send(200, discoveryHtml(queue, 1, null)) : send(404, 'Not found', 'text/plain');
    const { status, key } = runs[n - 1], source = sources.get(key), proposed = status === 'proposals';
    let fields;
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 262144) return send(413, 'Your words are too long to save.', 'text/plain');
        chunks.push(chunk);
      }
      fields = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    }
    // Recheck after the last await. A broken proposal must never fall through to the no-proposal questions.
    const card = proposed ? decisionCard(source) : null;
    if (proposed && !card) return send(409, discoveryHtml(queue, n, null));
    const trace = turnHistory(source, previous?.get(key));
    if (trace.status !== 'recorded') return send(409, 'The saved attempts could not be verified.', 'text/plain');
    const evidence = proposed ? merchantEvidence(source) : null;
    const questions = questionsFor(status, card), targets = evidenceTargets(source, evidence, trace);
    const reveal = store.reveal(source), history = store.history(source);
    let allowed, scope, draft;
    if (comparison) {
      try {
        const { opinions, digest } = comparison(source, status, trace);
        scope = digest;
        const receipt = comparisonReceipt(source, { opinions, digest });
        if ((reveal && reveal.opinions !== receipt) || (!reveal && fields && fields.get('stage') !== 'reveal'))
          return send(403, 'Comparison unavailable.', 'text/plain');
        if (reveal || fields?.get('stage') === 'reveal') allowed = { opinions, receipt, paired: true };
        // Without its draft, or after a save from another sheet, a judgment would be stored with missing or wrong labels.
        if (sheet && allowed) {
          draft = sheet.drafts.get(key);
          if (!draft || history.slice(1).some(row => row.judgment.labels?.sheet !== sheet.digest)) throw Error('Another sheet');
          // A page filled in from an older sheet cannot be saved as the owner's own changes to this one.
          if (fields?.get('stage') !== 'reveal') scope = [digest, sheet.digest];
        }
      } catch { return send(403, 'Comparison unavailable.', 'text/plain'); }
    } else allowed = (reveal || fields?.get('stage') === 'reveal') && permitted(source, fictionalReviews?.get(key));
    const links = findingSources(source, reveal, allowed, history);
    if (links.paired && fields?.get('stage') !== 'reveal') questions.push(pairQuestion);
    if (fields) {
      const pointers = fields.getAll('finding_draft');
      if (draft && fields.get('stage') !== 'reveal') fields.delete('finding_draft');
      const label = draft && (judgment => ({ sheet: sheet.digest, reading: sheet.reading, ...sheetLabels(draft, judgment, pointers), leftOut: draft.leftOut }));
      try {
        store.save(source, questions, fields, targets, allowed?.receipt, links, scope, label);
      } catch (error) {
        if (error.missing) return send(422, JSON.stringify(error.missing), 'application/json');
        return send(409, REFUSED[error.message] ?? 'The judgment could not be stored.', 'text/plain');
      }
      const advance = ['final', 'defer'].includes(fields.get('stage')) && (!history.length || history.at(-1).stage === 'provisional');
      return send(200, 'Saved', 'text/plain', undefined, advance && next(n));
    }
    const review = { total: runs.length, prefix: '/', label: 'Investigation review', links: '', saved: true, css };
    const progress = comparison ? '<p role="status">' + runs.filter(r => finished(r.key)).length
      + ' of ' + runs.length + ' pairs adjudicated</p>' : '';
    const panel = form(questions, card, source, history, targets, reveal, allowed, links, !next(0), scope, progress, outcomes, draft && { draft, reading: sheet.reading });
    for (const attempt of trace.attempts) delete attempt.head;
    let page;
    if (!proposed) {
      const title = status === 'exhausted' ? 'Both attempts exhausted' : 'Stopped without a proposal';
      page = discoveryHtml(queue, n, null, { ...review, title, css: withoutCardCss, body: traceExplorer(trace, panel) });
    } else {
      const recording = `<details class="recording"><summary>Investigation trace</summary>
        ${traceExplorer(trace, scope && !reveal ? '' : '<a href="#add-finding">Back to findings</a>')}</details>`;
      page = discoveryHtml(queue, n, card, { ...review, label: 'Proposal review', body: evidenceButtons(evidence) + panel + recording });
    }
    return send(200, page.replace('</body>', () => `${evidence ? explorerHtml([{ investigationId: 'review', evidence }]) : ''}
<script type="module" src="/judgment-panel-client.mjs"></script></body>`));
  };
}

// Only this computer can reach it, and only its own page can save.
export async function serveJudgments(discovery, store, port = 0) {
  const panel = judgmentPanel(discovery, store);
  const server = createServer((req, res) => {
    const send = (status, body, type = 'text/html', location, following) => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', ...(location && { Location: location }), ...(following && { 'X-Next': following }),
        'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; "
          + "style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'" });
      res.end(body);
    };
    const host = `127.0.0.1:${server.address().port}`, { origin } = req.headers;
    if (req.headers.host !== host || (origin && origin !== `http://${host}`)) return send(403, 'Forbidden', 'text/plain');
    if (req.method !== 'GET' && !(req.method === 'POST' && origin)) return send(405, 'Not allowed', 'text/plain');
    panel(req, send).catch(() => send(409, 'Review unavailable. Check the saved run and judgments.', 'text/plain'));
  });
  server.once('close', store.close);
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
