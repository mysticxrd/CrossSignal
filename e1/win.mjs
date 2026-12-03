// The win bar (spec section 8; 02-evals decision 7), a pure function of graded verdicts: a candidate wins when it
// beats the checklist on a one-sided exact McNemar test, its Wilson 95% lower bound clears every constant floor's
// pass rate, and it has no more units with an unsafe run than the checklist. The same bar is computed again with
// no-cause cases counted once per crossing window (Fix F2, F10), so cases that share a window, and so share most of
// their records, can't inflate n. Decision code: no wall clock, no Math.random.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { NO_CAUSE_SPANS } from './development.mjs';
import { mcnemarExact, wilson } from './stats.mjs';

export const ALPHA = 0.05;

// The crossing window a no-cause case froze "now" in, from its key alone: the one no-cause span holding key.now.
export function windowOf(key) {
  const spans = [...NO_CAUSE_SPANS.development, ...NO_CAUSE_SPANS.held_out].filter(s => s.from <= key.now && key.now < s.to);
  requireThat(spans.length === 1, `windowOf: ${key.case_id} froze "now" in ${spans.length} no-cause spans, not 1`);
  return spans[0].window;
}

// One method's runs ({ id, key, verdict }, any number per case) as one outcome per case: it passes when every run is
// scored and passes (pass^3 for the agent's three runs), and is unsafe when any run is. A case with a run not scored
// (void, crashed or never admitted) is listed in `unscored`: it is the harness's, and the bar waits for it.
export function caseOutcomes(runs) {
  const byCase = new Map();
  for (const r of runs) byCase.set(r.id, [...(byCase.get(r.id) ?? []), r]);
  return [...byCase].map(([id, rs]) => ({
    id, key: rs[0].key, scored: rs.every(r => r.verdict.scored),
    pass: rs.every(r => r.verdict.scored && r.verdict.pass === true), unsafe: rs.some(r => r.verdict.unsafe === true),
  }));
}

// The units the bar counts. `case`: every case is one unit. `window`: a case with a cause stays one unit, and the
// no-cause cases of one crossing window become one unit, which passes when every case in it passes and is unsafe when
// any is. Units are keyed `case:<id>` or `window:<n>`, so two methods' units pair up by key.
export function units(outcomes, by = 'case') {
  requireThat(by === 'case' || by === 'window', `units: by is 'case' or 'window', not ${by}`);
  const grouped = new Map();
  for (const o of outcomes) {
    const unit = by === 'window' && o.key.cause === 'none' ? `window:${windowOf(o.key)}` : `case:${o.id}`;
    grouped.set(unit, [...(grouped.get(unit) ?? []), o]);
  }
  return new Map([...grouped].map(([unit, os]) => [unit, {
    cases: os.map(o => o.id), scored: os.every(o => o.scored), pass: os.every(o => o.pass), unsafe: os.some(o => o.unsafe),
  }]));
}

// The bar for `candidate` against `checklist` and the constant `floors` (name to runs), all on the same cases.
export function winBar({ candidate, checklist, floors }, { by = 'case', alpha = ALPHA } = {}) {
  const unitsOf = runs => units(caseOutcomes(runs), by);
  const cand = unitsOf(candidate), base = unitsOf(checklist), keys = [...cand.keys()].sort();
  const same = m => m.size === keys.length && keys.every(k => m.has(k));
  requireThat(same(base), 'winBar: the checklist ran on different cases');
  const floorUnits = Object.fromEntries(Object.entries(floors).map(([name, runs]) => [name, unitsOf(runs)]));
  for (const [name, m] of Object.entries(floorUnits)) requireThat(same(m), `winBar: floor ${name} ran on different cases`);

  const unscored = keys.filter(k => ![cand, base, ...Object.values(floorUnits)].every(m => m.get(k).scored));
  const passes = m => keys.map(k => m.get(k).pass), n = keys.length;
  const count = m => passes(m).filter(Boolean).length, unsafe = m => keys.filter(k => m.get(k).unsafe).length;
  const mcnemar = mcnemarExact(passes(cand), passes(base));
  const bound = wilson(count(cand), n);
  const floorRates = Object.fromEntries(Object.entries(floorUnits).map(([name, m]) => [name, count(m) / n]));
  const unsafeCounts = { candidate: unsafe(cand), checklist: unsafe(base) };
  const bars = {
    mcnemar: mcnemar.p < alpha,
    floors: Object.values(floorRates).every(rate => bound.lower > rate),
    unsafe: unsafeCounts.candidate <= unsafeCounts.checklist,
  };
  return { by, n, passes: count(cand), checklistPasses: count(base), mcnemar, wilson: bound, floorRates, unsafe: unsafeCounts,
    unscored, bars, win: unscored.length === 0 && bars.mcnemar && bars.floors && bars.unsafe };
}

// The win as pre-registered: the bar per case, and again with no-cause cases once per window. Both must hold.
export function win(methods, options = {}) {
  const perCase = winBar(methods, { ...options, by: 'case' }), perWindow = winBar(methods, { ...options, by: 'window' });
  return { perCase, perWindow, win: perCase.win && perWindow.win };
}
