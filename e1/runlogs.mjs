// Ticket 21 (section 7 decision 18, amended 2026-12-02: plain page first): the owner's reading of a development batch.
// Every run log in a batch folder is graded again against its case's key, as `e1:watch` grades it, and the batch is
// drawn as one static page, failing runs first, each with the grader's reasons beside the run's full record (the
// replay's own sections, unmasked: this page stays local). Annotations are lines appended to
// reports/e1/annotations-<batch>.jsonl, keyed by (run_id, head), so a label always names the bytes it was given on; a
// later line for the same key wins. The filters answer "which runs" from the same rows. No clock, no randomness.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { buildCase } from './case.mjs';
import { grade } from './grader/grade.mjs';
import { inr } from './notices.mjs';
import { checkRecordedWorld } from './replay-world.mjs';
import { VOID_STATUSES, cardinality, verifyChain } from './run-log.mjs';
import { CSS, escapeHtml as h } from './view-html.mjs';
import { RUN_CSS, runSections } from './view-run-html.mjs';
import { runView } from './view-run.mjs';

// The investigation steps (GLOSSARY.md, "investigation step"), for the first wrong one; `none` for a run with none.
export const STEPS = Object.freeze(['read_signals', 'candidate_causes', 'test_lookalike', 'price', 'propose', 'none']);
// A failure mode is an open label the owner coins while reading, so only its shape is checked.
const LABEL = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const keyOf = (run_id, head) => `${run_id} ${head}`;

// Reading order: failing runs, then logs the page could not grade, then void or crashed ones, then passing runs.
const rank = r => (r.verdict?.scored ? (r.verdict.pass ? 3 : 0) : r.excluded ? 1 : 2);
const byReading = (a, b) => rank(a) - rank(b) || (a.run_id < b.run_id ? -1 : Number(a.run_id !== b.run_id));

// One run of a batch folder: its log as read, its head, and either its verdict or why it has none. Only a broken hash
// chain makes a log unreadable; one that breaks cardinality is read and graded, as the grader's harness_error fail.
function readRun(folder, file) {
  const unreadable = reason => ({ file, run_id: file.slice(0, -'.jsonl'.length), case_id: null, head: null, status: 'unreadable',
    events: null, tools: [], verdict: null, expected_cause: null, excluded: reason });
  let chain;
  try { chain = verifyChain(readFileSync(join(folder, file), 'utf8')); } catch (error) { return unreadable(error.message); }
  if (!chain.ok) return unreadable(`breaks its hash chain at seq ${chain.error.seq}: ${chain.error.reason}`);
  const { events, head } = chain, header = events[0];
  return { file, run_id: header.run_id, case_id: header.case_id, head, status: events.at(-1).status, events,
    tools: [...new Set(events.filter(e => e.type === 'call_intent').map(e => e.tool))], verdict: null, expected_cause: null,
    excluded: null, broken: cardinality(events).length > 0 };
}

// Every run log in `folder` (simulator journals skipped), graded against `keys` (the development keys file), in
// reading order. `rows` are the GA4 daily rows the worlds are built from.
export async function readBatch(folder, { keys, rows }) {
  const worlds = new Map(), runs = [];
  const worldOf = c => {
    if (!worlds.has(c.id)) {
      const spec = { ...c.spec, rows };
      delete spec.from; // the draw window, which only the counterfactual check reads
      worlds.set(c.id, buildCase(spec));
    }
    return worlds.get(c.id);
  };
  for (const file of readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl')).sort()) {
    const run = readRun(folder, file);
    runs.push(run);
    if (!run.events || run.status === 'crashed' || VOID_STATUSES.has(run.status)) continue;
    const c = keys.cases.find(k => k.id === run.case_id);
    if (!c) { run.excluded = `names no development case (${run.case_id})`; continue; }
    if (!run.broken) {
      try { await checkRecordedWorld(run.events, worldOf(c), c.key); } catch (error) {
        if (!['replay_mismatch', 'unreproducible'].includes(error.code)) throw error;
        run.excluded = `does not replay against this checkout's ${c.key.world_version}, so read it at its batch's commit (${error.message})`;
        continue;
      }
    }
    run.verdict = await grade({ events: run.events, key: c.key, world: worldOf(c) });
    run.expected_cause = c.key.cause;
    if (run.broken) run.status = run.verdict.status;
  }
  return runs.sort(byReading);
}

// One annotation of `run` (a readBatch row): the first wrong investigation step, an optional failure mode, whether the
// run's summary is faithful (the label the judge's agreement is measured against, ticket 23) and a note.
export function annotation(run, { step, mode = null, faithful = null, note = null }) {
  requireThat(run?.head, 'annotate: the run has no readable log, so no head to key the annotation on');
  requireThat(STEPS.includes(step), `annotate: --step is one of ${STEPS.join(', ')}`);
  requireThat(mode === null || LABEL.test(mode), 'annotate: --mode is a short label of lower-case letters, digits, _ and -');
  requireThat(faithful === null || faithful === 'yes' || faithful === 'no', 'annotate: --faithful is yes or no');
  requireThat(note === null || (typeof note === 'string' && note.trim() !== ''), 'annotate: --note is some text');
  return { run_id: run.run_id, head: run.head, case_id: run.case_id, step, mode, faithful: faithful === null ? null : faithful === 'yes', note };
}
export const annotationLine = a => `${JSON.stringify(a)}\n`;

// The annotations file's lines as a map from (run_id, head) to the last line for it.
export function parseAnnotations(text) {
  const out = new Map();
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    let a;
    try { a = JSON.parse(line); } catch { throw new Error(`annotations: line ${i + 1} is not JSON`); }
    requireThat(a?.run_id && a.head, `annotations: line ${i + 1} has no run_id and head`);
    out.set(keyOf(a.run_id, a.head), a);
  }
  return out;
}
export const annotationOf = (annotations, run) => annotations.get(keyOf(run.run_id, run.head)) ?? null;

// The runs matching every filter given: the log's status, a grader reason (the failing part), the annotated failure
// mode, a tool the run called, or its case.
export const filterRuns = (runs, { status, part, mode, tool, case: id } = {}, annotations = new Map()) => runs.filter(r =>
  (!status || r.status === status) && (!part || (r.verdict?.reasons ?? []).includes(part))
  && (!mode || annotationOf(annotations, r)?.mode === mode) && (!tool || r.tools.includes(tool)) && (!id || r.case_id === id));

const verdictText = r => r.verdict?.scored ? (r.verdict.pass ? 'pass' : `fail: ${r.verdict.reasons.join(', ')}`)
  : r.excluded ? `not graded: ${r.excluded}` : `not scored (${r.status})`;
const annotationText = a => a ? [`step ${a.step}`, a.mode && `mode ${a.mode}`, a.faithful !== null && `faithful ${a.faithful ? 'yes' : 'no'}`]
  .filter(Boolean).join(' · ') : 'not read';

// One printed line per run, for the query CLI.
export const sliceLine = (run, annotations) =>
  [run.run_id, run.case_id ?? '?', run.status, verdictText(run), annotationText(annotationOf(annotations, run))].join('  |  ');

function gradeBlock(r) {
  const v = r.verdict;
  const rows = [['Verdict', verdictText(r)], ['Expected cause', r.expected_cause ?? 'not graded'],
    ...(v?.priced ? [['Recoverable', `${inr(v.priced.recoverable_paise)} priced (${v.priced.kind_of_action.replaceAll('_', ' ')}), ${inr(v.expected_paise)} expected`]] : []),
    ...(v?.coverage ? [['Evidence seen', `${v.coverage.groups_seen} of ${v.coverage.groups} groups${v.thin ? ' (thin)' : ''}`]] : []),
    ...(v?.observed?.length ? [['Observing', v.observed.map(o => `${o.check}: ${o.refs.join(', ')}`).join('; ')]] : []),
    ...(v?.broken ? [['Broken log', v.broken.join('; ')]] : [])];
  return `<table class="grade">${rows.map(([k, x]) => `<tr><th>${h(k)}</th><td>${h(x)}</td></tr>`).join('')}</table>`;
}

function runBlock(r, annotations) {
  const a = annotationOf(annotations, r);
  const command = `node scripts/e1-runlogs.mjs annotate ${r.run_id} --step <${STEPS.join('|')}> --mode <label> --faithful <yes|no> --note "<text>"`;
  let record = '<p class="broken">The log could not be read.</p>';
  if (r.events) {
    try { record = runSections(runView(r.events), { withGrade: false }); } catch (error) {
      record = `<p class="broken">The record cannot be drawn: ${h(error.message)}</p>`;
    }
  }
  return `<article id="${h(r.run_id)}"><h2 class="run">${h(r.run_id)}</h2>${gradeBlock(r)}
<p class="annot"><strong>Annotation:</strong> ${h(annotationText(a))}${a?.note ? ` · ${h(a.note)}` : ''}</p><pre class="cmd">${h(command)}</pre>
${record}<p><a href="#index">Back to the index</a></p></article>`;
}

// The reading page of batch `batch`: an index, then every run in reading order.
export function readPage(batch, runs, annotations = new Map()) {
  const scored = runs.filter(r => r.verdict?.scored), failing = scored.filter(r => !r.verdict.pass).length;
  const read = runs.filter(r => annotationOf(annotations, r)).length;
  const index = runs.map(r => `<tr><td><a href="#${h(r.run_id)}">${h(r.run_id)}</a></td><td>${h(r.status)}</td><td>${h(verdictText(r))}</td><td>${h(annotationText(annotationOf(annotations, r)))}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal reading · ${h(batch)}</title><style>${CSS}${RUN_CSS}
h2.run{border-top:3px solid var(--ink);padding-top:12px;margin-top:32px}.cmd{background:var(--note);padding:6px}.grade th{width:9em}</style></head><body><main>
<h1>Reading batch ${h(batch)}</h1><p class="muted">Local only, unmasked. ${runs.length} logs · ${failing} of ${scored.length} scored runs fail · ${read} annotated.
Failing runs come first. Graded again by code against keys the agent never saw.</p>
<p><button type="button" onclick="const all=[...document.querySelectorAll('details')],open=!all.every(d=>d.open);all.forEach(d=>{d.open=open})">Open or close every detail</button></p>
<table id="index"><tr><th>Run</th><th>Status</th><th>Verdict</th><th>Annotation</th></tr>${index}</table>
${runs.map(r => runBlock(r, annotations)).join('\n')}
</main></body></html>`;
}
