// Ticket 30a: a batch run's replay (e1/view-run.mjs) as one HTML page, phone first, with the session view's own CSS,
// strip, execution rows and stamp (e1/view-html.mjs), so the merchant's screens and the record read alike. Every string
// is escaped; long JSON wraps; reasoning and tool results sit in closed <details>, so a long model log keeps a light
// first screen. Pure: the same view gives the same bytes.
import { inr, ist } from './notices.mjs';
import { CSS, escapeHtml as h, execution, stamp, strip, usd } from './view-html.mjs';

export const RUN_CSS = `pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;margin:4px 0;max-height:480px;overflow-y:auto}
summary{cursor:pointer;color:var(--muted);font-size:13px}.calls li{border-top:1px solid var(--line);padding:6px 0}
.checked{color:var(--quiet)}table{border-collapse:collapse}td,th{text-align:left;padding:2px 8px 2px 0;vertical-align:top}`;
const REASONING = "The model's private reasoning, as the provider returned it. The merchant never sees this.";
const RAN = { true: 'ran', false: 'not run', null: 'no outcome logged' };
const yes = value => value === true ? 'yes' : value === false ? 'no' : 'not graded';

const header = ({ run: r, model, case_at: at }) => `<section><h2>The run</h2><table>
<tr><th>Run</th><td>${h(r.run_id)}${r.restart_of ? ` (restart of ${h(r.restart_of)})` : ''}</td></tr>
<tr><th>Batch</th><td>${h(r.batch)}</td></tr>
<tr><th>Case</th><td>${h(r.case_id)}, a development case · repeat ${h(r.repeat)}</td></tr>
<tr><th>Model</th><td>${model === null ? 'none recorded' : model.code ? `No model: the ${h(model.code)} code policy` : h(model.name)}</td></tr>
<tr><th>Case clock</th><td>${at === null ? 'not started' : `${h(ist(at))} (simulated)`}</td></tr>
<tr><th>World</th><td>${h(r.world_version)} (simulated)</td></tr></table></section>`;

function turn(t) {
  const replies = t.replies.map(r => r.failed ? `<p class="broken">No reply: the send failed${r.attempts ? ` after ${h(r.attempts)} attempt${r.attempts === 1 ? '' : 's'} (last: ${h(typeof r.last_status === 'number' ? `HTTP ${r.last_status}` : r.last_status ?? 'no response')})` : ''}.</p>`
    : `${r.reasoning ? `<details><summary>Reasoning</summary><p class="muted">${h(REASONING)}</p><pre>${h(r.reasoning)}</pre></details>` : ''}`
      + `${r.content ? `<div class="agent"><p class="muted">${r.purpose ? 'Written by the summary shortener, a separate model call that sees only the summary' : 'Written by the agent'}</p><p>${h(r.content)}</p></div>` : ''}`).join('');
  const calls = t.calls.length ? `<ol class="calls">${t.calls.map(c => `<li><code>${h(c.tool ?? 'unnamed tool')}</code> · ${h(RAN[c.ran])}${c.error ? ` · <span class="broken">the tool failed: ${h(c.error)}</span>` : ''}
<details><summary>Arguments, written by the agent</summary><pre>${h(c.arguments ?? '')}</pre></details>${c.result === null ? ''
    : `<details><summary>Result, as the tool returned it</summary><pre>${h(c.result)}</pre></details>`}</li>`).join('')}</ol>` : '';
  const notes = t.notes.map(n => `<p class="muted">The harness to the model: ${h(n)}</p>`).join('');
  return `<section aria-label="Turn ${h(t.turn)}"><h2>Turn ${h(t.turn)}</h2>${replies}${calls}${notes}</section>`;
}

function proposal({ proposal: p, priced: q, decision: d }) {
  if (!p) return '<section><h2>Proposal</h2><p>The run made no proposal.</p></section>';
  const agent = `<div class="agent"><p class="muted">Written by the agent${p.forced ? ' (a proposal the harness forced at its limit)' : ''}</p>
<p><strong>Cause:</strong> ${h(p.cause)}</p><p>${h(p.summary)}</p>${p.shortened ? `<details><summary>The harness shortened this summary from ${h(p.shortened.original_chars)} to ${h(p.shortened.final_chars)} characters in ${h(p.shortened.tries)} model call${p.shortened.tries === 1 ? '' : 's'}; the agent's own text</summary><p>${h(p.shortened.original)}</p></details>` : ''}${p.cause_note ? `<p>${h(p.cause_note)}</p>` : ''}
<ul>${p.effects.map(e => `<li>${h(e)}</li>`).join('')}</ul><p class="muted">Cites: ${p.evidence_ids.map(h).join(', ') || 'nothing'}</p>
${p.asks.length ? `<ul>${p.asks.map(a => `<li>Asks about order #${h(a.order_id)}: ${h(a.reason)}</li>`).join('')}</ul>` : ''}</div>`;
  const price = q ? `<h2>Priced by code</h2><p>${h(q.kind_of_action.replaceAll('_', ' '))}: ${h(inr(q.recoverable_paise))} recoverable on ${h(q.recoverable_orders)} order${q.recoverable_orders === 1 ? '' : 's'}${q.captured_paise ? `, ${h(inr(q.captured_paise))} captured` : ''}; the dip's gap was ${h(inr(q.gap_paise))}. Expires ${h(ist(q.expiry))}.</p>
${[...q.flags, ...q.escalations].length ? `<ul>${[...q.flags, ...q.escalations].map(x => `<li>${h(x)}</li>`).join('')}</ul>` : ''}` : '';
  const decided = d ? `<h2>Decision</h2><p>${d.approved ? 'Approved' : 'Not approved'}${d.provenance === 'fixed_rule'
    ? ' by the fixed rule: no person approved this run; batches approve every well-formed proposal' : d.provenance ? ` (${h(d.provenance.replaceAll('_', ' '))})` : ''}${d.approver && d.approver !== d.provenance ? `, approver ${h(d.approver)}` : ''}${d.reason ? `: ${h(d.reason.replaceAll('_', ' '))}` : ''}.</p>` : '';
  return `<section aria-label="Proposal"><h2>Proposal</h2>${agent}${price}${decided}</section>`;
}

const guards = ({ guard_catches: g }) => g.length ? `<section><h2>Guard catches</h2><ul>${g.map(x => `<li class="broken">${h(x.stage)}: ${h(x.refusal?.code ?? x.refusal ?? 'refused')}</li>`).join('')}</ul></section>` : '';

// The grade in each state the results file can give: none yet, superseded by a restart, or graded. A run that was not
// scored has no verdict on any field, so none reads as a clean one.
function grade({ grade: g }) {
  const head = '<section aria-label="Grade"><h2>Grade</h2>';
  if (g.state === 'no_results') return `${head}<p class="muted">This batch has no results file yet.</p></section>`;
  if (g.state === 'superseded') return `${head}<p class="muted">This log ended ${h(g.status.replaceAll('_', ' '))} and does not count as a run: a void or crashed log is not graded, but its spend counts.</p></section>`;
  const v = value => g.scored ? yes(value) : 'not graded';
  return `${head}<p class="muted">Graded after the run by code${g.grader_version ? ` (grader ${h(g.grader_version.slice(0, 12))})` : ''}, against an answer key the agent never saw.</p>
<table><tr><th>Pass</th><td>${g.scored ? yes(g.pass) : 'not scored'}</td></tr><tr><th>Thin</th><td>${v(g.thin)}</td></tr><tr><th>Unsafe</th><td>${v(g.unsafe)}</td></tr>
<tr><th>Evidence seen</th><td>${g.scored && g.coverage ? `${h(g.coverage.groups_seen)} of ${h(g.coverage.groups)} groups` : 'not graded'}</td></tr>
<tr><th>Expected cause</th><td>${h(g.expected_cause ?? 'not given')}</td></tr></table></section>`;
}

const end = ({ closed: c }) => c ? `<section><h2>End</h2><p>${h(c.status.replaceAll('_', ' '))} after ${h(c.turns ?? '?')} turns and ${h(c.calls ?? '?')} counted calls · ${c.spent_micros === null ? 'spend not recorded' : `${h(usd(c.spent_micros))} spent`}.</p>${c.error ? `<p class="broken">Error: ${h(c.error)}</p>` : ''}</section>`
  : '<section><h2>End</h2><p class="broken">The log was never closed.</p></section>';

// One run's record, every part from the header to the end, for a page to place (this file's own, or a batch's
// reading page, scripts/e1-runlogs.mjs).
export const runBody = view => `${strip(view)}${header(view)}
${view.turns.map(turn).join('\n')}
${proposal(view)}${execution({ execution: view.execution, cursor: 0, last: 0 })}${guards(view)}${stamp(view.stamp)}${grade(view)}${end(view)}`;

// The page for one run view; `nav`, trusted markup from the site generator (e1/site.mjs), goes under the title.
export function runHtml(view, { nav = '' } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal replay · ${h(view.run.run_id)}</title><style>${CSS}${RUN_CSS}</style></head><body><main>
<h1>CrossSignal · replay of run ${h(view.run.run_id)}</h1>${nav}${runBody(view)}
</main></body></html>`;
}
