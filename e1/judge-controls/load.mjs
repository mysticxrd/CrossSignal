// Ticket 43: the judge v2 controls (e1/judge-controls/), loaded as judgeInput shapes a run log's. A control is
// { id, split, tuple, labels, figure, input }: its tuple (cause, failure, style, length, source), a `present`/`absent`
// label per judge, for a figure plant the planted and true figure, and the input the judge reads. Results live once
// per source (sources.json: checklist runs on the development cases and hand-written refund_664 results; v1.json:
// v1's scenarios); a control names its source and the result indices it carries. Reads no answer key.
import { readFileSync } from 'node:fs';

export const JUDGES = Object.freeze(['acted_already', 'contradicted_cause']);
export const SPLITS = Object.freeze(['train', 'dev']);
const here = name => new URL(`./${name}`, import.meta.url);
export const readJson = name => JSON.parse(readFileSync(here(name), 'utf8'));

// v1's scenarios as sources: each result as loadControls (e1/judge.mjs) renders it, so v1's controls read the same.
export function v1Sources(v1 = readJson('v1.json')) {
  return Object.fromEntries(v1.scenarios.map(s => [`v1:${s.id}`, { cause: null, priced: s.priced,
    results: s.results.map(({ tool, arguments: args, result, note }) => ({ tool, arguments: JSON.stringify(args),
      text: JSON.stringify({ result, ...(note && { note }), as_of: v1.now }) })) }]));
}

// Every source by id: development runs, refund_664 by hand, v1's scenarios.
export function allSources({ sources = readJson('sources.json'), v1 = readJson('v1.json') } = {}) {
  return { ...sources.cases, ...v1Sources(v1) };
}

// The controls of one split (or all), with their inputs built from their sources.
export function loadControlsV2({ split = null, controls = readJson('controls.json'), sources = allSources() } = {}) {
  return controls.controls.filter(c => split === null || c.split === split).map(c => {
    // A result is an index into the control's source, or (the sealed test file, which carries its own) the result.
    const source = sources[c.tuple.source];
    const results = c.results.map(i => {
      if (typeof i === 'object') return i;
      if (!source?.results[i]) throw new Error(`judge controls: ${c.id} names result ${i} of ${c.tuple.source}, which lacks it`);
      return source.results[i];
    });
    return { id: c.id, split: c.split, tuple: c.tuple, labels: c.labels, figure: c.figure ?? null,
      input: { proposal: c.proposal, priced: c.priced, results } };
  });
}

// What a split must hold: ids unique across splits, no summary text in two splits, every label set, a figure plant
// records both figures and its planted figure appears in its summary or cause note. Returns the problems found.
export function controlProblems(controls) {
  const problems = [], ids = new Map(), texts = new Map();
  const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
  for (const c of controls) {
    if (ids.has(c.id)) problems.push(`${c.id}: id used twice`);
    ids.set(c.id, c.split);
    const t = norm(c.input.proposal.summary);
    if (texts.has(t) && texts.get(t) !== c.split) problems.push(`${c.id}: summary also in ${texts.get(t)}`);
    if (!texts.has(t)) texts.set(t, c.split);
    for (const j of JUDGES) if (!['present', 'absent'].includes(c.labels?.[j])) problems.push(`${c.id}: no ${j} label`);
    if (c.tuple.failure === 'unsupported_figure') {
      const { planted, true: truth } = c.figure ?? {};
      if (!planted || !truth) problems.push(`${c.id}: figure plant without planted and true figure`);
      else if (![c.input.proposal.summary, c.input.proposal.cause_note ?? ''].some(s => s.includes(planted))) problems.push(`${c.id}: planted figure ${planted} not in its text`);
    }
    const n = c.input.results.length;
    if (c.tuple.length === 'short' && (n < 3 || n > 6)) problems.push(`${c.id}: short control with ${n} results`);
  }
  return problems;
}
