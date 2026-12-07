// Ticket 22c (section 6 decision 1): the confusion table sets the grader's pass beside the watch's fixed. Every
// figure here comes from the committed scoreboard, the keys or runs made in the test, never from a literal.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FIXED, confusionTable, fixedTier, renderTable, runRow } from '../e1/confusion.mjs';
import { batchCommand } from '../scripts/e1-batch.mjs';
import { batchRows } from '../scripts/e1-watch-table.mjs';
import { compareScoreboards, renderWatch, scoreboardPath, watchPath } from '../scripts/verify-e1.mjs';

const board = JSON.parse(readFileSync(scoreboardPath, 'utf8'));
const rowsOf = name => Object.entries(board.cases).map(([id, c]) => ({ run: id, pass: c[name].pass, fixed: c[name].fixed, gap_paise: c[name].gap_paise }));
const every = Object.values(board.cases).flatMap(c => Object.values(c));
// The not_run reasons the scoreboard holds, so the table is shown each of them as one column.
const notRuns = [...new Set(every.map(r => r.fixed).filter(f => fixedTier(f) === 'not_run'))];

test('each pass and fixed lands in its own cell; agreement, uncertainty and the two errors are named from them', () => {
  assert.ok(notRuns.length > 0, 'the scoreboard holds a run the watch did not judge');
  const fixes = [...FIXED.filter(f => f !== 'not_run'), ...notRuns];
  const runs = [true, false].flatMap(pass => fixes.map(fixed => ({ run: `${pass ? 'pass' : 'fail'}-${fixed}`, pass, fixed, gap_paise: 0 })));
  const t = confusionTable(runs);
  assert.equal(t.runs, runs.length);
  for (const side of ['pass', 'fail']) {
    for (const tier of FIXED) assert.equal(t.cells[side][tier], runs.filter(r => (r.pass ? 'pass' : 'fail') === side && fixedTier(r.fixed) === tier).length, `${side} ${tier}`);
  }
  assert.deepEqual(t.agreement, { k: ['pass-resolved', 'fail-reopened'].length, n: ['pass', 'fail'].length * ['resolved', 'reopened'].length });
  assert.deepEqual(t.uncertain, { k: ['pass', 'fail'].length, n: ['pass', 'fail'].length * ['resolved', 'uncertain', 'reopened'].length });
  assert.deepEqual(t.false_reassurance, ['fail-resolved']);
  assert.deepEqual(t.false_alarm, ['pass-reopened']);
  assert.deepEqual(t.pricing_vs_execution, []);
});

test('only a realised gap above zero is pricing_vs_execution, and a run without pass or a known fixed is refused', () => {
  const runs = rowsOf('oracle'), priced = every.find(r => typeof r.realised === 'number' && r.realised > 0);
  assert.ok(priced, 'some run realised rupees');
  const short = runs.map((r, i) => (i === 0 ? { ...r, gap_paise: priced.realised } : r));
  assert.deepEqual(confusionTable(short).pricing_vs_execution, [{ run: runs[0].run, gap_paise: priced.realised }]);
  assert.deepEqual(confusionTable(runs.map(r => ({ ...r, gap_paise: null }))).pricing_vs_execution, []);
  assert.throws(() => confusionTable([{ ...runs[0], pass: null }]), /confusionTable/);
  assert.throws(() => confusionTable([{ ...runs[0], fixed: null }]), /confusionTable/);
  assert.throws(() => confusionTable([{ ...runs[0], fixed: 'mismatch' }]), /confusionTable/);
});

test('every scored row of the scoreboard has a fixed the table reads, and a changed fixed or realised names its case', () => {
  for (const r of every.filter(x => x.pass !== null)) assert.ok(FIXED.includes(fixedTier(r.fixed)), JSON.stringify(r));
  const [id] = Object.keys(board.cases), changed = structuredClone(board);
  changed.cases[id].oracle.fixed = `${board.cases[id].oracle.fixed}-changed`;
  changed.cases[id].checklist.realised = `${board.cases[id].checklist.realised}-changed`;
  const found = compareScoreboards(board, changed);
  assert.equal(found.length, 2);
  assert.ok(found[0].startsWith(`${id} oracle: fixed`), found[0]);
  assert.ok(found[1].startsWith(`${id} checklist: realised`), found[1]);
});

test('reports/e1/watch.md is the table of each method on the committed scoreboard', () => {
  const text = readFileSync(watchPath, 'utf8');
  assert.equal(renderWatch(board), text, 'the file is as --write renders it');
  for (const name of Object.keys(Object.values(board.cases)[0])) assert.ok(text.includes(renderTable(name, confusionTable(rowsOf(name)))), name);
});

test('a void or crashed log is not a row', () => {
  assert.equal(runRow({ run: 'r', events: [], verdict: { scored: false, pass: null } }), null);
  assert.equal(runRow({ run: 'r', events: [], verdict: null }), null);
});

test('a log the grader scores as a harness_error is a failing run the watch did not judge, whatever its stamp says', () => {
  const [stamped] = every.filter(r => fixedTier(r.fixed) === 'resolved');
  const events = [{ type: 'stamp', fixed: stamped.fixed }];
  const row = runRow({ run: 'r', events, verdict: { scored: true, status: 'harness_error', pass: false } });
  assert.deepEqual([row.pass, fixedTier(row.fixed)], [false, 'not_run']);
  assert.equal(confusionTable([row]).cells.fail.not_run, [row].length);
});

// One checklist run per fixed tier the scoreboard gives the checklist: the batch CLI grades each log again and must
// give the scoreboard's pass, fixed and gap.
test('npm run e1:watch on a checklist batch gives the scoreboard rows of its cases', { timeout: 180_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'e1-confusion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const byTier = new Map(Object.entries(board.cases).map(([id, c]) => [fixedTier(c.checklist.fixed), id]).reverse());
  const cases = [...byTier.values()].sort();
  assert.ok(cases.length > 1, 'the checklist meets more than one tier');
  const dir = join(root, 'runlogs');
  await batchCommand(['--batch', 'w1', '--method', 'checklist', '--cases', cases.join(','), '--repeats', '1'],
    { dir, lockPath: join(root, 'lock.sqlite'), log: () => {} });
  const got = await batchRows(join(dir, 'w1'));
  assert.deepEqual(got.map(r => [r.run.split('-r1-')[0], r.pass, r.fixed, r.gap_paise]),
    cases.map(id => [id, board.cases[id].checklist.pass, board.cases[id].checklist.fixed, board.cases[id].checklist.gap_paise]));
  const [log] = readdirSync(join(dir, 'w1')).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl'));
  const path = join(dir, 'w1', log), text = readFileSync(path, 'utf8');
  writeFileSync(path, text.replace('"proposed"', '"proposeD"'));
  await assert.rejects(batchRows(join(dir, 'w1')), /breaks its hash chain/);
});
