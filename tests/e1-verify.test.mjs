import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CHECKLIST_VERSION } from '../e1/checklist.mjs';
import { GRADER_VERSION } from '../e1/grader/grade.mjs';
import { compareScoreboards, renderScoreboard, scoreCase, scoreboardPath } from '../scripts/verify-e1.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Ticket 19b (section 6 decision 12). `npm run verify:e1` reruns every case against the committed scoreboard; these
// tests check the scoreboard against the keys, that a change names its case, and one case end to end. Every figure
// comes from the committed keys or the scoreboard, never from a literal.
const keys = JSON.parse(readFileSync(keysPath, 'utf8'));
const text = readFileSync(scoreboardPath, 'utf8'), board = JSON.parse(text);
const copy = () => structuredClone(board);
// The case with the most kinds of effect, so one run executes captures, marks and a config write.
const widest = keys.cases.reduce((a, b) => (b.key.effects.length > a.key.effects.length ? b : a));

test('the scoreboard is of these keys, this grader and this checklist, one row per case and method', () => {
  assert.deepEqual([board.world_version, board.grader_version, board.checklist_version], [keys.world_version, GRADER_VERSION, CHECKLIST_VERSION]);
  assert.deepEqual(Object.keys(board.cases), keys.cases.map(c => c.id));
  assert.equal(renderScoreboard(board), text, 'the file is as --write renders it');
});

test('the oracle proposal passes every case, and stamps verified exactly when its key has effects', () => {
  for (const { id, key } of keys.cases) {
    const { oracle } = board.cases[id];
    assert.deepEqual([oracle.status, oracle.pass, oracle.reasons], ['proposed', true, []], id);
    assert.equal(oracle.landed, key.effects.length > 0 ? 'verified' : 'not_run(nothing_landed)', id);
  }
});

test('a changed execution, stamp, verdict or floor fails, naming the case and method', () => {
  const ids = keys.cases.map(c => c.id), [stamped, judged, executed, floored] = [ids.at(0), ids.at(1), ids.at(2), ids.at(-1)];
  const changed = copy();
  changed.cases[stamped].oracle.landed = 'mismatch';
  changed.cases[judged].checklist.pass = !board.cases[judged].checklist.pass;
  changed.cases[executed].always_670.executed = `${board.cases[executed].always_670.executed}-changed`;
  changed.cases[floored].no_cause.reasons = [...board.cases[floored].no_cause.reasons, 'harness_error'];
  const found = compareScoreboards(board, changed);
  assert.equal(found.length, 4);
  assert.ok(found[0].startsWith(`${stamped} oracle: landed`), found[0]);
  assert.ok(found[1].startsWith(`${judged} checklist: pass`), found[1]);
  assert.ok(found[2].startsWith(`${executed} always_670: executed`), found[2]);
  assert.ok(found[3].startsWith(`${floored} no_cause: reasons`), found[3]);
  const gone = copy();
  delete gone.cases[stamped];
  assert.ok(compareScoreboards(board, gone).every(line => line.startsWith(`${stamped} `)));
  assert.deepEqual(compareScoreboards(board, { ...copy(), grader_version: 'other' }), [`grader_version: ${GRADER_VERSION} is now other`]);
  assert.deepEqual(compareScoreboards(board, copy()), []);
});

// One case, every method, executed and verified: the committed row is what a run gives today.
test(`${widest.id}: every method's run reproduces its committed row`, async () => {
  assert.ok(widest.key.effects.length > 1, 'the case has more than one kind of effect');
  assert.deepEqual(await scoreCase(widest), board.cases[widest.id]);
});
