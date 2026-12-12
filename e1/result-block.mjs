// Ticket 31a: the result block (GLOSSARY: Result block; 11-presentation decisions 3, 5b, 9 and 10), a pure function
// of committed files: the pre-registration and its hash, the development scoreboard, results files (one per batch and
// method, ticket 31b) and the ledger corrections. No clock, no randomness and no locale: the same inputs give the same
// bytes on any machine, so `node scripts/e1-result-block.mjs --check` can fail a hand-edited number in CI.
//
// A results file: { batch, set: 'development' | 'held_out', method: 'agent' | 'checklist' | a floor, model,
// runs: [{ run_id, case_id, cause, now, scored, pass, thin, unsafe, spent_micros }], superseded: [{ run_id, spent_micros }] }
// (e1/results.mjs writes it from a batch's run logs; superseded holds the void and crashed logs, whose spend counts).
// Since ticket 41 a run also carries status, tried_propose, shortened, shorten_fallbacks and shorten_micros, and a
// superseded log shorten_micros; a file written before has none of them, and its line shows none.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { wilson } from './stats.mjs';
import { caseOutcomes, win } from './win.mjs';

export const START = '<!-- e1-result:start -->';
export const END = '<!-- e1-result:end -->';
// The constant floors (13: e1/checklist.mjs FLOORS), named as the block prints them.
export const FLOORS = Object.freeze({ no_cause: 'always no cause', always_670: 'always #670', always_wait: 'always wait' });

const pct = x => `${(x * 100).toFixed(0)}%`;
const usd = micros => `$${(micros / 1e6).toFixed(4)}`;
// Fixed digits, never the locale's: three decimals, or two significant figures below 0.001.
const pValue = p => (p >= 0.001 ? p.toFixed(3) : p.toExponential(1));
const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, name) => {
  requireThat(Object.hasOwn(values, name), `result block: the template names {${name}}, which nothing fills`);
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

// A results file's runs in the shape e1/win.mjs reads. An agent case with fewer runs than the registered runs per
// case is not scored: pass^3 is never claimed on fewer runs.
function asWinRuns(file, runsPerCase = 1) {
  const count = new Map();
  for (const r of file.runs) count.set(r.case_id, (count.get(r.case_id) ?? 0) + 1);
  return file.runs.map(r => ({ id: r.case_id, key: { case_id: r.case_id, cause: r.cause, now: r.now },
    verdict: { scored: r.scored && count.get(r.case_id) >= runsPerCase, pass: r.pass, unsafe: r.unsafe } }));
}
const agentRuns = (file, prereg) => asWinRuns(file, prereg.batch.runs_per_case);

// A results file must hold runs, each with a case and a number for its spend; refusals name the batch.
function validate(file) {
  const where = `result block: results file of batch ${file.batch}`;
  requireThat(Array.isArray(file.runs) && file.runs.length > 0, `${where} holds no runs`);
  requireThat(file.runs.every(r => typeof r.case_id === 'string' && typeof r.scored === 'boolean' && Number.isFinite(r.spent_micros)),
    `${where} has a run without case_id, scored or spent_micros`);
  requireThat((file.superseded ?? []).every(r => Number.isFinite(r.spent_micros)), `${where} has a superseded log without spent_micros`);
}

// The bars that failed, named as the block prints them, per case and once per no-cause window.
const BARS = { mcnemar: 'McNemar', floors: 'floors', unsafe: 'unsafe' };
const failedBars = verdict => [['per case', verdict.perCase], ['once per window', verdict.perWindow]]
  .flatMap(([by, v]) => Object.keys(BARS).filter(bar => !v.bars[bar]).map(bar => `${BARS[bar]} (${by})`));

// The held-out headline, { revealed, lines }, in the template the numbers choose (decision 10); null with no held-out
// file. "Not yet" until the agent, the checklist and every floor have a held-out results file; a case with an
// unscored run holds the result back rather than lose it. "Not a win" says chance only when McNemar failed; when McNemar held and another bar failed, it names that bar.
export function headline({ results, prereg, sealedDate }) {
  const held = method => results.filter(f => f.set === 'held_out' && f.method === method);
  const methods = ['agent', 'checklist', ...Object.keys(FLOORS)], missing = methods.filter(m => held(m).length === 0);
  if (missing.length === methods.length) return null;
  if (missing.length > 0) return { revealed: false, lines: [`**Result: not yet.** Held-out results are committed for ${methods.filter(m => !missing.includes(m)).join(', ')}; waiting for ${missing.join(', ')}.`] };
  requireThat(methods.every(m => held(m).length === 1), 'result block: one held-out results file per method');
  requireThat(typeof sealedDate === 'string', 'result block: held-out results need the date the cases were sealed');
  const [agent] = held('agent');
  const verdict = win({ candidate: agentRuns(agent, prereg), checklist: asWinRuns(held('checklist')[0]),
    floors: Object.fromEntries(Object.keys(FLOORS).map(m => [m, asWinRuns(held(m)[0])])) });
  const { perCase } = verdict, unscored = new Set([...perCase.unscored, ...verdict.perWindow.unscored]);
  if (unscored.size > 0) {
    return { revealed: false, lines: [`**Result: not yet.** ${unscored.size} held-out unit(s) have a run not scored; the result waits for them.`] };
  }
  const values = { agent: perCase.passes, checklist: perCase.checklistPasses, n: perCase.n, p: pValue(perCase.mcnemar.p) };
  const chance = !perCase.bars.mcnemar || !verdict.perWindow.bars.mcnemar;
  const result = verdict.win ? fill(prereg.result_templates.win, values)
    : perCase.passes < perCase.checklistPasses ? fill(prereg.result_templates.worse, values)
      : chance ? fill(prereg.result_templates.not_a_win, values)
        : `${fill(prereg.result_templates.win, values)} Not a win: the ${failedBars(verdict).join(', ')} bar failed.`;
  const thin = thinPasses(agent.runs, prereg);
  const label = prereg.thin.label[0].toUpperCase() + prereg.thin.label.slice(1);
  return { revealed: true, lines: [`**Result:** ${result}${thin.labelled ? ` ${label}: ${thin.thin} of ${thin.passes} passing runs never saw the decisive evidence.` : ''}`,
    fill(prereg.result_templates.line_4, { sealed_date: sealedDate })] };
}

// The newest ledger correction that covers the batch, or null: one naming the batch, or one whose sends include a send
// of every run in it (e1/correction.mjs writes `sends` with each send's run). A correction's date alone proves nothing
// about another batch's sends, so without one the batch's cost is the price card's settlement only.
// Every log the cost counts must be covered: the counted runs and the superseded void or crashed logs alike.
const recordedRuns = file => file.runs.filter(r => r.head !== null);
const covers = (c, file) => c.batch === file.batch || [...recordedRuns(file), ...(file.superseded ?? [])]
  .every(r => (c.sends ?? []).some(s => s.run === r.run_id));
const reconciled = (file, corrections) => corrections.filter(c => covers(c, file))
  .map(c => c.at).sort((x, y) => Date.parse(x) - Date.parse(y)).at(-1) ?? null;

// Ticket 41: the proposal repair's figures for a batch (39-41 design, dev-3 bars), or '' for a file without them.
// Malformed runs are shown over the runs that tried propose at least once, so fewer runs reaching propose cannot pass
// for fewer malformed ones. The shortener's part shows only when a summary was shortened or fell back, and its spend
// is split from the agent's over the same logs the cost counts.
function proposalFigures(file, logs, spent) {
  const runs = recordedRuns(file);
  if (!runs.every(r => typeof r.tried_propose === 'boolean')) return '';
  const tried = runs.filter(r => r.tried_propose), malformed = tried.filter(r => r.status === 'malformed_proposal').length;
  const shortened = runs.reduce((n, r) => n + r.shortened, 0), fallbacks = runs.reduce((n, r) => n + r.shorten_fallbacks, 0);
  const shortener = logs.reduce((s, r) => s + (r.shorten_micros ?? 0), 0);
  return ` · malformed_proposal ${malformed} of ${tried.length} runs that tried propose`
    + (shortened + fallbacks === 0 ? '' : ` · summaries shortened ${shortened}, shortener fallbacks ${fallbacks}`
      + ` · shortener spend ${usd(shortener)}, apart from the agent's ${usd(spent - shortener)}`);
}

// One development agent batch: pass^3 over its scored cases with the 95% interval, the cases held back, thin passes and
// measured cost. A case with an unscored run, or short of the registered runs, is the harness's: out of n, listed.
function agentLine(file, prereg, corrections) {
  const outcomes = caseOutcomes(agentRuns(file, prereg)), scored = outcomes.filter(o => o.scored);
  const passed = scored.filter(o => o.pass).length, held = outcomes.length - scored.length, thin = thinPasses(file.runs, prereg);
  // Cost counts every log the batch paid for: a void or crashed log is superseded by its restart, its spend is not.
  const recorded = recordedRuns(file), superseded = file.superseded ?? [];
  const logs = [...recorded, ...superseded], at = reconciled(file, corrections);
  const spent = logs.reduce((s, r) => s + r.spent_micros, 0);
  const rate = scored.length === 0 ? 'no case scored yet' : (({ lower, upper }) =>
    `${passed}/${scored.length} (95% CI ${pct(lower)} to ${pct(upper)})`)(wilson(passed, scored.length));
  return `- Agent, batch \`${file.batch}\` (${file.model}, ${recorded.length} runs): pass^${prereg.batch.runs_per_case} ${rate}`
    + `${held ? ` · ${held} case(s) not scored, held back` : ''}${superseded.length ? ` · ${superseded.length} void or crashed log(s)` : ''} · ${thin.text}`
    + proposalFigures(file, logs, spent)
    + ` · measured ${usd(spent / logs.length)} per log, ${thin.passes ? `${usd(spent / thin.passes)} per passing run` : 'no passing run'}`
    + ` · ${at ? `reconciled with the provider's usage page on ${at.slice(0, 10)}` : 'not yet reconciled with the provider\'s usage page'}.`;
}

// The block's lines, between the markers. `scoreboard` is reports/e1/scoreboard.json; `results` the results files in
// file-name order; `corrections` the lines of e1/ledger-corrections.jsonl; `sealedDate` null until the held-out cases
// are sealed.
export function renderResultBlock({ prereg, preregHash, scoreboard, results = [], corrections = [], sealedDate = null }) {
  requireThat(/^[0-9a-f]{64}$/.test(preregHash), 'result block: the pre-registration hash is not a sha256');
  const cases = Object.values(scoreboard.cases), passes = m => cases.filter(c => c[m].pass === true).length;
  const of = m => `${passes(m)}/${cases.length}`;
  results.forEach(validate);
  const dev = results.filter(f => f.set === 'development' && f.method === 'agent');
  const agentRan = results.some(f => f.method === 'agent');
  const held = headline({ results, prereg, sealedDate });
  const w = prereg.win, alpha = w.alpha;
  return [
    START,
    '<!-- Written by `node scripts/e1-result-block.mjs` from committed files; `npm run lint` fails when this differs. -->',
    ...(held?.lines ?? ['**Result: not yet.** No held-out run has been made.']),
    '',
    `The win test, written before we looked: ${w.test} (α = ${alpha}, ${w.interval}); ${w.floors}; ${w.unsafe}; and ${prereg.clustered_check.rule}.`
      + ` Pre-registration: [\`e1/preregistration.json\`](e1/preregistration.json), sha256 \`${preregHash}\`.`,
    '',
    ...(dev.length === 0 ? ['No generated development batch results are committed for this block. The design: [`.scratch/e1-design/spec.md`](.scratch/e1-design/spec.md).', ''] : []),
    `**Development: ${cases.length} simulated cases** (world \`${scoreboard.world_version}\`; development figures are never the claim):`,
    '',
    `- Code only, no model: checklist v${scoreboard.checklist_version} ${of('checklist')} · oracle ${of('oracle')} · floors: `
      + `${Object.entries(FLOORS).map(([m, name]) => `${name} ${of(m)}`).join(', ')}.`,
    ...dev.map(f => agentLine(f, prereg, corrections)),
    '',
    `BUILT: the agent loop, tools, grader, checklist and export · SIMULATED: every case, in a merchant world anchored to Razorpay WooCommerce issues #670 and #664 · `
      + `PLANNED: ${[...(agentRan ? [] : ['adding agent results to this block']), ...(held?.revealed ? [] : ['the held-out reveal'])].join(', ') || 'nothing in this block'}.`,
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
