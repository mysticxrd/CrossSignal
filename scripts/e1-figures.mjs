// Ticket 42: `unsupported_figure` (e1/figures.mjs) over run logs or the judge's controls, offline; nothing is sent.
//   node scripts/e1-figures.mjs runs <dir> [<dir> ...] [--perturb]
//     each readable run log with a proposal: its figures traced, every unsupported one listed with its run and text.
//   node scripts/e1-figures.mjs controls [--perturb]
//     the dev controls: flags on clean proposals and catches of planted figures.
// Ticket 45B: each also prints the three outcomes (verified, contradicted, unable to verify) beside 45A's flags,
// with coverage per metric, so a checker that answers "unable to verify" to everything cannot look successful.
// --perturb: the coincidence rate. Each supported number or percent is moved by ±3, 7, 10 and 15% (beyond 5% only
// when the text marks it approximate) and traced again; the share still accepted is printed.
// Ticket 45E: --perturb also prints the stress test on matched denominators. Every number and percent is moved the
// same way, whether or not anything supported it, and each move is put to both checks: 45A's trace, which any
// matching number accepts, and 45B's outcome, which only a recognised claim's records verify. Covered is the same
// count over the figures 45B verified before the move.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { OUTCOMES, derive, outcomeCounts, pricedFigures, readResult, trace, unsupportedFigures, verifiesMoved, writtenOf } from '../e1/figures.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';
import { figureScore } from '../e1/judge-score.mjs';
import { judgeInput } from '../e1/judge.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { logFiles } from './e1-replay.mjs';

const MOVES = [0.85, 0.9, 0.93, 0.97, 1.03, 1.07, 1.1, 1.15];

// The class a figure's coincidence is counted in: amounts carry most of a summary's claim, small counts and percents
// are reachable from almost any long result.
export const figureClass = f => (f.kind === 'percent' ? 'percent' : f.rupees || f.value >= 1000 ? 'amount' : 'count')
  + (f.tol > Math.max(0.5, f.value * 0.01) ? ', approximate' : ', exact');

// Every supported number moved off its value, re-traced against the same results: { class: [accepted, tried] }.
export function perturb(input) {
  const results = input.results.map(r => { const x = readResult(r.text, r.arguments); return { ...x, derived: derive(x) }; });
  const priced = pricedFigures(input.priced);
  const by = {};
  for (const fig of unsupportedFigures(input, { readResults: results }).figures) {
    // A figure code wrote from a claim (ticket 45D) was never traced by its wording, so it measures no coincidence.
    if (!fig.by || fig.by === 'claim' || !['number', 'percent'].includes(fig.kind) || !fig.value) continue;
    for (const m of MOVES) {
      const value = fig.value * m;
      if (Math.abs(value - fig.value) <= fig.tol) continue; // inside what the writing allows: not a wrong figure
      const c = (by[figureClass(fig)] ??= [0, 0]);
      c[1]++;
      if (trace({ ...fig, value }, results, priced)) c[0]++;
    }
  }
  return by;
}

// { class: { tried, trace, outcome, covered, coveredOutcome } }: moves tried, accepted by 45A's trace, verified by 45B,
// then the same two counts over figures 45B verified as written. A figure code wrote from a claim (45D) is left out.
export function stress(input) {
  const results = input.results.map(r => { const x = readResult(r.text, r.arguments); return { ...x, derived: derive(x) }; });
  const priced = pricedFigures(input.priced);
  const by = {};
  for (const fig of unsupportedFigures(input, { readResults: results }).figures) {
    if (fig.by === 'claim' || !['number', 'percent'].includes(fig.kind) || !fig.value) continue;
    for (const m of MOVES) {
      const value = fig.value * m;
      if (Math.abs(value - fig.value) <= fig.tol) continue;
      const c = (by[figureClass(fig)] ??= { tried: 0, trace: 0, outcome: 0, covered: 0, coveredOutcome: 0 });
      const verified = verifiesMoved(fig, value);
      c.tried++; c.trace += trace({ ...fig, value }, results, priced) ? 1 : 0; c.outcome += verified ? 1 : 0;
      if (fig.outcome === 'verified') { c.covered++; c.coveredOutcome += verified ? 1 : 0; }
    }
  }
  return by;
}

// A plant's outcome: its worst figure, so a verified piece cannot hide a contradicted or unchecked one.
export function plantOutcome(control, figures) {
  const { planted } = control.figure;
  const mine = figures.filter(f => {
    const start = (control.input.proposal[f.where] ?? '').indexOf(planted);
    return start >= 0 && f.at < start + planted.length && f.at + f.text.length > start;
  });
  return ['contradicted', 'unable to verify', 'verified'].find(o => mine.some(f => f.outcome === o)) ?? 'not extracted';
}

const pct = (a, b) => `${a}/${b}${b ? ` (${(100 * a / b).toFixed(1)}%)` : ''}`;

export function main(args, { log = console.log } = {}) {
  const { values, positionals: [command, ...dirs] } = parseArgs({ args, options: { perturb: { type: 'boolean' } }, allowPositionals: true });
  const items = [];
  if (command === 'controls') {
    const controls = loadControlsV2({ split: 'dev' });
    const checks = new Map();
    log('unsupported_figure ' + figureScore(controls, input => {
      const result = unsupportedFigures(input);
      checks.set(input, result);
      return result;
    }).text);
    for (const c of controls) if (c.figure || c.tuple.failure === 'none') {
      items.push({ id: c.id, expect: c.figure ? 'planted' : 'clean', plant: c.figure?.planted, input: c.input, check: checks.get(c.input), control: c });
    }
  } else if (command === 'runs' && dirs.length) {
    for (const dir of dirs.map(d => resolve(d))) for (const f of logFiles(dir)) {
      const chain = verifyChain(readFileSync(join(dir, f), 'utf8'));
      const input = chain.ok && chain.events.length ? judgeInput(chain.events) : null;
      if (input) items.push({ id: chain.events[0].run_id, input: { ...input, written: writtenOf(chain.events) } });
    }
  } else throw new Error('usage: node scripts/e1-figures.mjs runs <dir> [<dir> ...] [--perturb] | controls [--perturb]');
  let figures = 0, flagged = 0, runsFlagged = 0, contradictedRuns = 0;
  const all = [], plants = {};
  const moved = {}, stressed = {};
  const out = [];
  for (const it of items) {
    const r = it.check ?? unsupportedFigures(it.input);
    figures += r.figures.length; flagged += r.unsupported.length;
    if (r.unsupported.length) runsFlagged++;
    all.push(...(it.expect === 'planted' ? [] : r.figures));
    if (r.figures.some(f => f.outcome === 'contradicted') && it.expect !== 'planted') contradictedRuns++;
    const plant = it.expect === 'planted' ? plantOutcome(it.control, r.figures) : undefined;
    if (plant) plants[plant] = (plants[plant] ?? 0) + 1;
    out.push({ id: it.id, expect: it.expect, plant: it.plant, plantOutcome: plant,
      unsupported: r.unsupported.map(f => ({ text: f.text, where: f.where, kind: f.kind })),
      outcomes: r.figures.map(({ text, phrase, where, metric, outcome, evidence, calculation, reason }) => ({ text, phrase, where, metric, outcome, evidence, calculation, reason })) });
    for (const f of r.unsupported) log(`${it.id}${it.expect ? ` (${it.expect}${it.plant ? `, ${it.plant}` : ''})` : ''} ${f.where}: ${f.kind} "${f.text}"`);
    if (values.perturb) for (const [c, [a, t]] of Object.entries(perturb(it.input))) { const m = (moved[c] ??= [0, 0]); m[0] += a; m[1] += t; }
    if (values.perturb && it.expect !== 'planted') {
      for (const [c, s] of Object.entries(stress(it.input))) { const m = (stressed[c] ??= { tried: 0, trace: 0, outcome: 0, covered: 0, coveredOutcome: 0 }); for (const k in s) m[k] += s[k]; }
    }
  }
  log(`${items.length} proposals, ${figures} figures: ${flagged} unsupported, in ${pct(runsFlagged, items.length)} proposals`);
  const plantCount = Object.values(plants).reduce((a, b) => a + b, 0), unplanted = items.length - plantCount;
  if (plantCount) log(`45B plants: ${[...OUTCOMES, 'not extracted'].map(o => `${o} ${plants[o] ?? 0}/${plantCount}`).join(', ')}`);
  const counts = outcomeCounts(all);
  log(`45B ${plantCount ? 'clean' : 'all'} figures: ${OUTCOMES.map(o => `${o} ${pct(counts[o], counts.figures)}`).join(', ')}; `
    + `decided ${pct(counts.decided, counts.figures)}; proposals with a contradiction ${pct(contradictedRuns, unplanted)}`);
  for (const [m, c] of Object.entries(counts.byMetric).sort()) log(`  ${m}: ${OUTCOMES.map(o => `${o} ${c[o]}`).join(', ')}`);
  if (values.perturb) for (const c of Object.keys(moved).sort()) log(`coincidence, ${c}: moved figures still accepted ${pct(...moved[c])}`);
  if (values.perturb) {
    for (const [c, s] of Object.entries(stressed).sort()) {
      log(`stress, ${c}: whole batch ${s.tried} moves, 45A accepts ${pct(s.trace, s.tried)}, 45B verifies ${pct(s.outcome, s.tried)}; `
        + `covered (45B verified as written) 45B verifies ${pct(s.coveredOutcome, s.covered)}`);
    }
  }
  return { items: out, figures, flagged, runsFlagged, plants, outcomes: counts, contradictedRuns, coincidence: values.perturb ? moved : null,
    stress: values.perturb ? stressed : null };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
