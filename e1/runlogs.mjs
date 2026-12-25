// Ticket 21 (section 7 decision 18): the reading side of error analysis. A batch's graded run logs become rows the
// query CLI filters (status, failing part, failure mode, tool, case) and one plain page per batch, failing runs first,
// each run drawn by the replay's own renderer (e1/view-run-html.mjs) from its log masked as the export masks it. The
// owner's annotations, one JSON line each in reports/e1/annotations-<batch>.jsonl, are keyed by (run_id, head) and a
// later line for a key wins, so the file is only ever appended to. Analysis code: it changes no harness or grader
// version and never writes into a batch folder.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { maskLog } from './export.mjs';
import { canonicalJson } from './canonical.mjs';
import { inr } from './notices.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { CSS, escapeHtml as h } from './view-html.mjs';
import { runView } from './view-run.mjs';
import { RUN_CSS, runBody } from './view-run-html.mjs';

// The investigation steps (GLOSSARY), as the annotation's first wrong one; `none` when no step went wrong.
export const STEPS = Object.freeze(['read_signals', 'candidate_causes', 'test_lookalike', 'price', 'propose', 'none']);
const LABEL = /^[a-z0-9][a-z0-9_-]*$/;
const keyOf = (runId, head) => `${runId}|${head}`;
// A verified log's head: the sha256 of its last line, every line being canonical (e1/run-log.mjs verifyChain).
export const headOf = events => sha256(canonicalJson(events.at(-1)));

// One annotation line, checked: a failure mode is a short label the owner names while reading (GLOSSARY), never a
// fixed list, so only its shape is checked.
export function annotation({ run_id, head, step, mode = null, faithful = null, note = null }) {
  requireThat(STEPS.includes(step), `annotate: --step is one of ${STEPS.join(', ')}, not ${step}`);
  requireThat(mode === null || LABEL.test(mode), `annotate: --mode is a lower-case label (letters, digits, _ and -), not ${mode}`);
  requireThat([null, 'yes', 'no'].includes(faithful), `annotate: --faithful is yes or no, not ${faithful}`);
  return { run_id, head, step, mode, faithful: faithful === null ? null : faithful === 'yes', note };
}

export const appendAnnotation = (file, record) => appendFileSync(file, `${JSON.stringify(record)}\n`);

// The annotations in `file` by (run_id, head), each key's last line; no file is no annotations.
export function readAnnotations(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
    if (!line) continue;
    let a;
    try { a = JSON.parse(line); } catch { throw new Error(`${file}: line ${index + 1} is not JSON; mend it by hand`); }
    out.set(keyOf(a.run_id, a.head), a);
  }
  return out;
}

// A run's verdict as a word: fail, pass or one of the reasons it has none.
const outcome = r => r.verdict?.scored ? (r.verdict.pass ? 'pass' : 'fail') : r.excluded ? 'excluded' : 'not_scored';
const RANK = { fail: 0, excluded: 1, not_scored: 2, pass: 3 };

// What a log says of its run before any grading: all a filter reads, except the failing parts.
function factsOf(events, annotations) {
  const { run_id, case_id } = events[0], head = headOf(events);
  return { run_id, case_id, status: events.at(-1).status, head,
    tools: [...new Set(events.filter(e => e.type === 'call_intent').map(e => e.tool))].sort(),
    annotation: annotations.get(keyOf(run_id, head)) ?? null };
}

// The rows of graded logs ({ file, events, verdict, excluded }, scripts/e1-watch-table.mjs gradedLogs), failing first
// and then by run id, each with its head, tools called, failing parts and annotation.
export function runRows(logs, annotations = new Map()) {
  return logs.map(({ events, verdict, excluded, cause = null }) => {
    const row = { ...factsOf(events, annotations), events, verdict, excluded, cause, parts: verdict?.reasons ?? [] };
    // A log that breaks cardinality may have no closing line, so its status is the grader's harness_error.
    if (verdict?.status === 'harness_error') row.status = 'harness_error';
    return { ...row, outcome: outcome(row) };
  }).sort((a, b) => RANK[a.outcome] - RANK[b.outcome] || (a.run_id < b.run_id ? -1 : Number(a.run_id !== b.run_id)));
}

// The rows every given filter keeps; `mode` reads the annotation, so a run not yet annotated has none.
export const filterRows = (rows, { status, part, mode, tool, case: caseId } = {}) => rows.filter(r =>
  (!status || r.status === status) && (!part || r.parts.includes(part)) && (!mode || r.annotation?.mode === mode)
  && (!tool || r.tools.includes(tool)) && (!caseId || r.case_id === caseId));

// Whether a log could still pass `filters` once graded (gradedLogs' `wanted`), by filterRows' own rules. Only a verdict
// answers `part` or the status harness_error, which the grader gives a broken log whatever its closing line says.
export const mayMatch = (filters, annotations = new Map()) => events =>
  filterRows([factsOf(events, annotations)], { ...filters, part: null,
    status: filters.status === 'harness_error' ? null : filters.status }).length > 0;

const said = a => a ? `step ${a.step}${a.mode ? ` · mode ${a.mode}` : ''}${typeof a.faithful !== 'boolean' ? '' : ` · faithful ${a.faithful ? 'yes' : 'no'}`}` : 'not annotated';

// The slice as plain text: one line per run.
export const renderSlice = (rows, total) => [`${rows.length} of ${total} runs`, ...rows.map(r =>
  `${r.run_id}  ${r.case_id}  ${r.status}  ${r.outcome}${r.parts.length ? ` (${r.parts.join(', ')})` : ''}  ${r.tools.length} tools called  ${said(r.annotation)}`)].join('\n');

// The run's view from its log masked as the export masks it, graded by `verdict` through a results-shaped object, the
// one input runView takes a grade from: a void or crashed log is superseded, an excluded one is a row not scored.
function viewOf(r, batch) {
  const masked = verifyChain(maskLog(r.events, { head: r.head, sha256: 'not exported' }).text).events;
  const v = r.verdict ?? { scored: false, pass: null };
  const voided = !r.verdict && !r.excluded;
  return runView(masked, { results: { batch, grader_version: r.verdict?.grader_version ?? null,
    runs: voided ? [] : [{ run_id: r.run_id, head: r.head, scored: v.scored, pass: v.pass, thin: v.thin ?? null,
      unsafe: v.unsafe ?? false, coverage: v.coverage ?? null, cause: r.cause }],
    superseded: voided ? [{ run_id: r.run_id, head: r.head, status: r.status }] : [] } });
}

// The grader's figures a failing part is judged by: the rupees priced against the key's, the decisive evidence seen,
// and what a check in observe mode would have failed. Empty for a run with no verdict or a log that broke cardinality.
function figures(v) {
  const out = [];
  if (v?.priced) out.push(`Recoverable: ${inr(v.priced.recoverable_paise)} priced (${v.priced.kind_of_action.replaceAll('_', ' ')}), ${inr(v.expected_paise)} expected`);
  if (v?.coverage) out.push(`Evidence seen: ${v.coverage.groups_seen} of ${v.coverage.groups} groups${v.thin ? ' (thin)' : ''}`);
  for (const o of v?.observed ?? []) out.push(`Observing ${o.check}: ${o.refs.join(', ')}`);
  if (v?.broken) out.push(`Broken log: ${v.broken.join('; ')}`);
  return out.map(line => `<p>${h(line)}</p>`).join('');
}

// The reading page of `rows` (already ordered and filtered) for `batch`: a contents list, the logs left out because
// they could not be read ({ file, reason }), then each run's record.
export function readPage(batch, rows, total, unreadable = []) {
  const runs = rows.map(r => `<article id="${h(r.run_id)}"><h1>${h(r.run_id)} · ${h(r.outcome.replace('_', ' '))}</h1>
<section aria-label="Reading notes"><p><strong>Failing parts:</strong> ${h(r.parts.join(', ') || 'none')}${r.excluded ? ` · <span class="broken">excluded: ${h(r.excluded)}</span>` : ''}</p>
${figures(r.verdict)}<p><strong>Annotation:</strong> ${h(said(r.annotation))}${r.annotation?.note ? ` · ${h(r.annotation.note)}` : ''}</p>
<p class="muted">node scripts/e1-runlogs.mjs annotate ${h(r.run_id)} --step &lt;step&gt; --mode &lt;label&gt; --faithful yes|no --note "…"</p></section>
${runBody(viewOf(r, batch))}</article>`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal reading · ${h(batch)}</title><style>${CSS}${RUN_CSS}article{border-top:3px solid var(--line);margin-top:24px}</style></head><body><main>
<h1>CrossSignal · batch ${h(batch)}, ${rows.length} of ${total} runs, failing first</h1>
<p class="muted">A local reading page: strings masked as the export masks them; the grade names the answer key's cause, which the agent never saw.</p>
${unreadable.length ? `<p class="broken">Left out, unreadable: ${unreadable.map(u => `${h(u.file)} (${h(u.reason)})`).join('; ')}</p>` : ''}
<ol>${rows.map(r => `<li><a href="#${h(r.run_id)}">${h(r.run_id)}</a> · ${h(r.outcome.replace('_', ' '))}${r.parts.length ? ` (${h(r.parts.join(', '))})` : ''} · ${h(said(r.annotation))}</li>`).join('')}</ol>
${runs.join('\n')}
</main></body></html>`;
}
