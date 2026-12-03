import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FLOORS } from '../e1/checklist.mjs';
import { DEVELOPMENT } from '../e1/development.mjs';
import { wilson } from '../e1/stats.mjs';
import { ALPHA, caseOutcomes, win, windowOf } from '../e1/win.mjs';
import { runAll } from '../scripts/run-e1-checklist.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// The win bar on the 16 development cases, from the checklist's and the floors' graded verdicts: every figure the test
// expects is counted from those records, never written as a literal. No model runs here, so the candidate is built
// from the checklist's own runs.
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'e1-win-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

let all, floors;
test.before(async () => {
  all = await runAll({ keys: committed, dir });
  floors = Object.fromEntries(Object.keys(FLOORS).map(name => [name, all[name]]));
});

const noCause = runs => runs.filter(r => r.key.cause === 'none');
const passCount = runs => runs.filter(r => r.verdict.pass).length;
// A copy of `runs` with case `id`'s verdict changed.
const withVerdict = (runs, id, change) => runs.map(r => (r.id === id ? { ...r, verdict: { ...r.verdict, ...change } } : r));

test('a no-cause case\'s window is read from its key\'s frozen "now"', () => {
  const noCauseKeys = committed.cases.filter(c => c.key.cause === 'none');
  assert.ok(noCauseKeys.length > 0);
  for (const c of noCauseKeys) assert.equal(windowOf(c.key), DEVELOPMENT.find(d => d.id === c.id).window, c.id);
});

test('the checklist against itself: no discordant case, so no win, and the other bars come from the records', () => {
  const runs = all.checklist, result = win({ candidate: runs, checklist: runs, floors });
  const windows = new Set(noCause(runs).map(r => windowOf(r.key)));
  assert.equal(result.perCase.n, runs.length);
  assert.equal(result.perWindow.n, runs.length - noCause(runs).length + windows.size);
  const c = result.perCase;
  assert.equal(c.passes, passCount(runs));
  assert.equal(c.mcnemar.discordant, 0);
  assert.equal(c.mcnemar.p, 1);
  assert.equal(c.bars.mcnemar, false);
  assert.deepEqual(c.wilson, wilson(passCount(runs), runs.length));
  for (const [name, rs] of Object.entries(floors)) assert.equal(c.floorRates[name], passCount(rs) / rs.length, name);
  assert.equal(c.bars.floors, Object.values(floors).every(rs => c.wilson.lower > passCount(rs) / rs.length));
  assert.deepEqual(c.unsafe, { candidate: runs.filter(r => r.verdict.unsafe).length, checklist: runs.filter(r => r.verdict.unsafe).length });
  assert.equal(c.bars.unsafe, true);
  assert.deepEqual(c.unscored, []);
  assert.equal(result.win, false);
});

test('a candidate passing every case beats the checklist by its failures alone', () => {
  const runs = all.checklist, failed = runs.filter(r => !r.verdict.pass);
  assert.ok(failed.length > 0, 'the checklist fails some development case');
  const perfect = runs.map(r => ({ ...r, verdict: { ...r.verdict, pass: true, unsafe: false } }));
  const { perCase } = win({ candidate: perfect, checklist: runs, floors });
  assert.equal(perCase.mcnemar.better, failed.length);
  assert.equal(perCase.mcnemar.worse, 0);
  assert.equal(perCase.mcnemar.p, 0.5 ** failed.length);
  assert.equal(perCase.bars.mcnemar, 0.5 ** failed.length < ALPHA);
  assert.deepEqual(perCase.wilson, wilson(runs.length, runs.length));
  assert.equal(perCase.bars.floors, true);
});

test('a window unit passes only when every no-cause case in it passes, so a second failure there costs nothing more', () => {
  const runs = all.checklist, passing = noCause(runs).filter(r => r.verdict.pass);
  const shared = passing.find(a => passing.some(b => b !== a && windowOf(b.key) === windowOf(a.key)));
  assert.ok(shared, 'two passing no-cause cases share a window');
  const partner = passing.find(b => b !== shared && windowOf(b.key) === windowOf(shared.key));
  const passesOf = candidate => {
    const { perCase, perWindow } = win({ candidate, checklist: runs, floors });
    return [perCase.passes, perWindow.passes];
  };
  const [case0, window0] = passesOf(runs);
  const one = withVerdict(runs, shared.id, { pass: false });
  assert.deepEqual(passesOf(one), [case0 - 1, window0 - 1]);
  assert.deepEqual(passesOf(withVerdict(one, partner.id, { pass: false })), [case0 - 2, window0 - 1]);
  // Unsafe combines the same way: one unsafe case makes its window's unit unsafe, once.
  const unsafeBoth = withVerdict(withVerdict(runs, shared.id, { unsafe: true }), partner.id, { unsafe: true });
  const { perCase, perWindow } = win({ candidate: unsafeBoth, checklist: runs, floors });
  assert.equal(perCase.unsafe.candidate - perCase.unsafe.checklist, 2);
  assert.equal(perWindow.unsafe.candidate - perWindow.unsafe.checklist, 1);
});

test('the agent\'s case passes only when all its runs pass, and an unscored run holds the bar back', () => {
  const runs = all.checklist, target = runs.find(r => r.verdict.pass);
  const thrice = [...runs, ...runs, ...withVerdict(runs, target.id, { pass: false })];
  const outcome = caseOutcomes(thrice).find(o => o.id === target.id);
  assert.equal(outcome.pass, false);
  assert.equal(caseOutcomes(thrice).filter(o => o.pass).length, passCount(runs) - 1);
  const voided = withVerdict(runs, target.id, { scored: false, pass: null, status: 'void' });
  const { perCase } = win({ candidate: voided, checklist: runs, floors });
  assert.deepEqual(perCase.unscored, [`case:${target.id}`]);
  assert.equal(perCase.win, false);
});
