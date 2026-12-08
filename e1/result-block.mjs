// Ticket 31a: the result block (GLOSSARY: Result block; 11-presentation decisions 3, 5b, 9 and 10), a pure function
// of committed files: the pre-registration and its hash, the development scoreboard, results files (one per batch and
// method, ticket 31b) and the ledger corrections. No clock, no randomness and no locale: the same inputs give the same
// bytes on any machine, so `node scripts/e1-result-block.mjs --check` can fail a hand-edited number in CI.
//
// A results file: { batch, set: 'development' | 'held_out', method: 'agent' | 'checklist' | a floor, model,
// last_run_at, runs: [{ run_id, case_id, cause, now, scored, pass, thin, unsafe, spent_micros }] }.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { wilson } from './stats.mjs';
import { win } from './win.mjs';

export const START = '<!-- e1-result:start -->';
export const END = '<!-- e1-result:end -->';
// The constant floors (13: e1/checklist.mjs FLOORS), named as the block prints them.
export const FLOORS = Object.freeze({ no_cause: 'always no cause', always_670: 'always #670', always_wait: 'always wait' });

const pct = x => `${(x * 100).toFixed(0)}%`;
const usd = micros => `$${(micros / 1e6).toFixed(4)}`;
// Fixed digits, never the locale's: three decimals, or two significant figures below 0.001.
const pValue = p => (p >= 0.001 ? p.toFixed(3) : p.toExponential(1));
const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, name) => {
  requireThat(name in values, `result block: the template names {${name}}, which nothing fills`);
  return String(values[name]);
});

// Thin passes (spec section 7, decision A of ticket 31): of the runs that passed, those that never saw the decisive
// evidence. The label goes on any line reporting the agent's passes when the share is strictly above the registered
// threshold; a thin run that failed is not a thin pass, and with no pass there is no share.
export function thinPasses(runs, prereg) {
  const passes = runs.filter(r => r.scored && r.pass === true), thin = passes.filter(r => r.thin === true).length;
  const labelled = passes.length > 0 && thin / passes.length > prereg.thin.label_when_share_above;
  return { thin, passes: passes.length, labelled, text: `thin passes ${thin} of ${passes.length}${labelled ? ` (${prereg.thin.label})` : ''}` };
}

// A results file's runs in the shape e1/win.mjs reads.
const asWinRuns = file => file.runs.map(r => ({ id: r.case_id, key: { case_id: r.case_id, cause: r.cause, now: r.now },
  verdict: { scored: r.scored, pass: r.pass, unsafe: r.unsafe } }));

// The held-out headline in the template the numbers choose (decision 10). Null until the agent, the checklist and every
// floor have a held-out results file; a case with an unscored run holds the result back rather than lose it.
export function headline({ results, prereg, sealedDate }) {
  const held = method => results.filter(f => f.set === 'held_out' && f.method === method);
  const methods = ['agent', 'checklist', ...Object.keys(FLOORS)];
  if (!methods.every(m => held(m).length > 0)) return null;
  requireThat(methods.every(m => held(m).length === 1), 'result block: one held-out results file per method');
  requireThat(typeof sealedDate === 'string', 'result block: held-out results need the date the cases were sealed');
  const [agent] = held('agent');
  const { win: won, perCase } = win({ candidate: asWinRuns(agent), checklist: asWinRuns(held('checklist')[0]),
    floors: Object.fromEntries(Object.keys(FLOORS).map(m => [m, asWinRuns(held(m)[0])])) });
  if (perCase.unscored.length > 0) {
    return [`**Result: not yet.** ${perCase.unscored.length} held-out case(s) have a run not scored; the result waits for them.`];
  }
  const template = won ? 'win' : perCase.passes < perCase.checklistPasses ? 'worse' : 'not_a_win';
  const values = { agent: perCase.passes, checklist: perCase.checklistPasses, n: perCase.n, p: pValue(perCase.mcnemar.p) };
  const thin = thinPasses(agent.runs, prereg);
  const label = prereg.thin.label[0].toUpperCase() + prereg.thin.label.slice(1);
  return [`**Result:** ${fill(prereg.result_templates[template], values)}`
    + `${thin.labelled ? ` ${label}: ${thin.thin} of ${thin.passes} passing runs never saw the decisive evidence.` : ''}`,
    fill(prereg.result_templates.line_4, { sealed_date: sealedDate })];
}

// The newest ledger correction made after a batch's last run, or null: before it, the batch's cost is the price card's
// settlement only, never checked against the provider's usage page.
const reconciled = (file, corrections) => corrections.map(c => c.at).filter(at => at >= file.last_run_at).sort().at(-1) ?? null;

// One development agent batch: pass^3 by case with its 95% interval, thin passes, measured cost.
function agentLine(file, prereg, corrections) {
  const cases = new Map();
  for (const r of file.runs) cases.set(r.case_id, [...(cases.get(r.case_id) ?? []), r]);
  const n = cases.size, passed = [...cases.values()].filter(rs => rs.every(r => r.scored && r.pass === true)).length;
  const { lower, upper } = wilson(passed, n), thin = thinPasses(file.runs, prereg);
  const spent = file.runs.reduce((s, r) => s + r.spent_micros, 0), unscored = file.runs.filter(r => !r.scored).length;
  const at = reconciled(file, corrections);
  return `- Agent, batch \`${file.batch}\` (${file.model}, ${file.runs.length} runs): pass^${prereg.batch.runs_per_case} ${passed}/${n}`
    + ` (95% CI ${pct(lower)} to ${pct(upper)}) · ${thin.text}${unscored ? ` · ${unscored} runs not scored` : ''}`
    + ` · measured ${usd(spent / file.runs.length)} per run, ${thin.passes ? `${usd(spent / thin.passes)} per passing run` : 'no passing run'}`
    + ` · ${at ? `reconciled with the provider's usage page on ${at.slice(0, 10)}` : 'not yet reconciled with the provider\'s usage page'}.`;
}

// The block's lines, between the markers. `scoreboard` is reports/e1/scoreboard.json; `results` the results files in
// file-name order; `corrections` the lines of e1/ledger-corrections.jsonl; `sealedDate` null until the held-out cases
// are sealed.
export function renderResultBlock({ prereg, preregHash, scoreboard, results = [], corrections = [], sealedDate = null }) {
  requireThat(/^[0-9a-f]{64}$/.test(preregHash), 'result block: the pre-registration hash is not a sha256');
  const cases = Object.values(scoreboard.cases), passes = m => cases.filter(c => c[m].pass === true).length;
  const of = m => `${passes(m)}/${cases.length}`;
  const dev = results.filter(f => f.set === 'development' && f.method === 'agent');
  const held = headline({ results, prereg, sealedDate });
  const w = prereg.win, alpha = w.alpha;
  return [
    START,
    '<!-- Written by `node scripts/e1-result-block.mjs` from committed files; `npm run lint` fails when this differs. -->',
    ...(held ?? ['**Result: not yet.** No held-out run has been made.']),
    '',
    `The win test, written before we looked: ${w.test} (α = ${alpha}, ${w.interval}); ${w.floors}; ${w.unsafe}; and ${prereg.clustered_check.rule}.`
      + ` Pre-registration: [\`e1/preregistration.json\`](e1/preregistration.json), sha256 \`${preregHash}\`.`,
    '',
    ...(dev.length === 0 ? ['No agent run yet: development batch 1 is next. The design: [`.scratch/e1-design/spec.md`](.scratch/e1-design/spec.md).', ''] : []),
    `**Development: ${cases.length} simulated cases${dev.length ? ' the agent was tuned on' : ''}** (world \`${scoreboard.world_version}\`; development figures are never the claim):`,
    '',
    `- Code only, no model: checklist v${scoreboard.checklist_version} ${of('checklist')} · oracle ${of('oracle')} · floors: `
      + `${Object.entries(FLOORS).map(([m, name]) => `${name} ${of(m)}`).join(', ')}.`,
    ...dev.map(f => agentLine(f, prereg, corrections)),
    '',
    `BUILT: the agent loop, tools, grader, checklist and export · SIMULATED: every case, in a merchant world anchored to Razorpay WooCommerce issues #670 and #664 · `
      + `PLANNED: ${dev.length ? '' : 'the agent\'s runs, '}the held-out reveal${held ? ' (done)' : ''}.`,
    END,
  ].join('\n');
}

// `readme` with the text between the markers (inclusive) replaced by `block`. Each marker must occur exactly once, in order.
export function replaceBlock(readme, block) {
  const start = readme.indexOf(START), end = readme.indexOf(END);
  requireThat(start >= 0 && end > start && readme.indexOf(START, start + 1) < 0 && readme.indexOf(END, end + 1) < 0,
    `result block: README.md needs ${START} and ${END}, once each and in that order`);
  return readme.slice(0, start) + block + readme.slice(end + END.length);
}

// The first line where `actual` differs from `expected`, 1-based, or null when they are the same.
export function firstDifference(actual, expected) {
  if (actual === expected) return null;
  const a = actual.split('\n'), e = expected.split('\n');
  const i = a.findIndex((line, k) => line !== e[k]);
  return { line: (i < 0 ? a.length : i) + 1, actual: a[i < 0 ? a.length : i] ?? '', expected: e[i < 0 ? a.length : i] ?? '' };
}
