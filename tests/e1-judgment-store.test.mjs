import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { binding, openNotes } from '../e1/discovery-notes.mjs';
import { judgmentBinding, openJudgments } from '../e1/judgment-store.mjs';
import { questionsFor } from '../e1/owner-judgment.mjs';

// Fictional runs and answers, taken from no recorded investigation.
const run = { run_id: 'fictional-run', head: 'a'.repeat(64) };
const questions = questionsFor('no_proposal', null);
const clear = { useful: 'yes', stopping: 'yes', guidance: 'yes' };
const doubt = { ...clear, guidance: 'no', guidance_note: 'It never says who to ask.' };
const form = (revision, stage, answers, source = run) =>
  new URLSearchParams({ binding: judgmentBinding(source, revision), revision, stage, ...answers });

function open(t) {
  const dir = mkdtempSync(join(tmpdir(), 'judgments-')), file = join(dir, 'private', 'judgments.sqlite'), opened = [];
  t.after(() => { for (const store of opened) store.close(); rmSync(dir, { recursive: true, force: true }); });
  const again = () => { opened.push(openJudgments(file)); return opened.at(-1); };
  const store = again();
  return { dir, file, again, save: (...args) => store.save(run, questions, form(...args)), store,
    stages: () => store.history(run).map(row => row.stage) };
}

test('provisional, final and corrected judgments are added one after another', t => {
  const { again, save, stages } = open(t);
  save(0, 'provisional', { useful: 'partly' }); // Gaps are kept as gaps.
  save(1, 'provisional', clear);
  save(2, 'final', clear);
  save(3, 'final', doubt);
  assert.deepEqual(stages(), ['provisional', 'provisional', 'final', 'correction']);
  const kept = again().history(run); // As another process would read it after a restart.
  assert.deepEqual(kept.map(row => row.judgment.answers.guidance), [{ answer: null, note: '' }, { answer: 'yes', note: '' },
    { answer: 'yes', note: '' }, { answer: 'no', note: 'It never says who to ask.' }]);
  assert.ok(kept.every(row => row.saved_at));
  assert.throws(() => save(4, 'provisional', clear), /already final/);
  save(4, 'final', clear); // Changing back to an earlier answer is a correction too.
  assert.deepEqual(stages(), ['provisional', 'provisional', 'final', 'correction', 'correction']);
});

test('a repeated save stores one revision', t => {
  const { again, save, stages } = open(t);
  for (let i = 0; i < 2; i++) save(0, 'provisional', clear);
  save(1, 'provisional', clear); // Reloaded, then saved again with nothing changed.
  assert.deepEqual(stages(), ['provisional']);
  for (let i = 0; i < 2; i++) save(1, 'final', clear);
  save(2, 'final', clear);
  assert.deepEqual(stages(), ['provisional', 'final']);
  for (let i = 0; i < 2; i++) save(2, 'final', doubt);
  save(0, 'provisional', clear); // A late retry of the first save.
  again().save(run, questions, form(2, 'final', doubt));
  assert.deepEqual(stages(), ['provisional', 'final', 'correction']);
});

test('a conflicting or stale save is refused', t => {
  const { again, save, stages, store } = open(t);
  save(0, 'provisional', clear);
  assert.throws(() => again().save(run, questions, form(0, 'provisional', doubt)), /Conflicting revision/);
  assert.throws(() => save(0, 'final', clear), /Conflicting revision/); // The same answers do not make it final.
  assert.throws(() => save(2, 'final', clear), /Stale form/);
  for (const revision of ['-1', '1.0', '', 'x'])
    assert.throws(() => save(revision, 'final', { ...clear, binding: judgmentBinding(run, Number(revision)) }), /Stale form/, revision);
  for (const [name, value] of [['stage', 'provisional'], ['revision', 1], ['binding', judgmentBinding(run, 1)]]) {
    const twice = form(1, 'final', clear);
    twice.append(name, value);
    assert.throws(() => store.save(run, questions, twice), /Stale form/, name);
  }
  for (const token of ['', judgmentBinding(run, 0), judgmentBinding({ ...run, head: 'b'.repeat(64) }, 1),
    judgmentBinding({ ...run, run_id: 'another-run' }, 1), binding(run, 1)])
    assert.throws(() => save(1, 'final', { ...clear, binding: token }), /Stale form/);
  for (const stage of ['', 'correction']) assert.throws(() => save(1, stage, clear), /Unknown stage/);
  assert.throws(() => save(1, 'final', { ...clear, approve: 'yes' }), /Unexpected answer: approve/);
  assert.deepEqual(stages(), ['provisional']);
  // Another run, or the same run with another log head, is another history.
  for (const other of [{ ...run, head: 'b'.repeat(64) }, { ...run, run_id: 'another-run' }]) {
    assert.deepEqual(store.history(other), []);
    store.save(other, questions, form(0, 'final', clear, other));
    assert.deepEqual(store.history(other).map(row => row.stage), ['final']);
  }
  assert.deepEqual(stages(), ['provisional']);
});

test('a final judgment and its corrections must be complete', t => {
  const { save, stages } = open(t);
  const gap = { ...clear, stopping: '' }, unexplained = { ...clear, guidance: 'no' };
  const refused = (revision, answers, missing) => assert.throws(() => save(revision, 'final', answers),
    error => { assert.equal(error.message, 'Incomplete judgment'); assert.deepEqual(error.missing, missing); return true; });
  refused(0, gap, [{ id: 'stopping', needs: 'answer' }]);
  refused(0, unexplained, [{ id: 'guidance', needs: 'note' }]);
  save(0, 'final', clear);
  refused(1, gap, [{ id: 'stopping', needs: 'answer' }]);
  assert.throws(() => save(1, 'provisional', doubt), /already final/); // It cannot go back to being provisional.
  assert.deepEqual(stages(), ['final']);
});

test('saved judgments cannot be changed or removed', t => {
  const { file, save, store } = open(t);
  save(0, 'final', clear);
  const before = store.history(run), db = new DatabaseSync(file);
  try {
    assert.throws(() => db.exec("UPDATE judgments_v1 SET data='{}'"), /only added to/);
    assert.throws(() => db.exec('DELETE FROM judgments_v1'), /only added to/);
    assert.throws(() => db.exec(`INSERT OR REPLACE INTO judgments_v1(run_id,head,revision,stage,data)
      SELECT run_id,head,revision,stage,'{}' FROM judgments_v1`), /only added to/);
  } finally { db.close(); }
  assert.deepEqual(store.history(run), before);
});

test('a save that SQLite undoes itself reports why', t => {
  const { save, stages } = open(t), exec = DatabaseSync.prototype.exec;
  const failing = t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    if (sql !== 'COMMIT') return exec.call(this, sql);
    exec.call(this, 'ROLLBACK');
    throw Error('database or disk is full');
  });
  assert.throws(() => save(0, 'final', clear), /disk is full/);
  failing.mock.restore();
  assert.deepEqual(stages(), []);
  save(0, 'final', clear);
  assert.deepEqual(stages(), ['final']);
});

test('the independent reviews stay identical, including when a save is interrupted', t => {
  const { dir, file, again, save } = open(t);
  const reviews = join(dir, 'owner.sqlite'), notes = openNotes(reviews);
  notes.save(run, false, new URLSearchParams({ binding: binding(run, 0), revision: 0, observation: 'It stopped early.' }));
  notes.close();
  const original = readFileSync(reviews), unchanged = () => assert.ok(readFileSync(reviews).equals(original));

  // Given the reviews by mistake, it refuses before writing anything.
  assert.throws(() => openJudgments(reviews), /Not a judgment file/);
  unchanged();
  save(0, 'provisional', clear);
  unchanged();

  // Killed at the commit. The note is large enough that part of the save has already reached the file.
  const size = statSync(file).size;
  const child = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    import { openJudgments, judgmentBinding } from ${JSON.stringify(new URL('../e1/judgment-store.mjs', import.meta.url).href)};
    const store = openJudgments(process.argv[1]), run = ${JSON.stringify(run)}, exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) { if (sql === 'COMMIT') process.kill(process.pid, 'SIGKILL'); return exec.call(this, sql); };
    store.save(run, ${JSON.stringify(questions)}, new URLSearchParams({ binding: judgmentBinding(run, 1), revision: 1, stage: 'final',
      ...${JSON.stringify(clear)}, guidance: 'no', guidance_note: 'x'.repeat(8_000_000) }));
    console.log('saved');`, file], { encoding: 'utf8' });
  assert.notEqual(child.status, 0);
  assert.equal(child.stdout + child.stderr, '');
  assert.ok(statSync(file).size > size && existsSync(file + '-journal'), 'the save was not under way');

  const store = again();
  assert.deepEqual(store.history(run).map(row => row.stage), ['provisional']);
  store.save(run, questions, form(1, 'final', doubt)); // The interrupted revision is still free.
  assert.deepEqual(store.history(run).map(row => row.stage), ['provisional', 'final']);
  unchanged();
});
