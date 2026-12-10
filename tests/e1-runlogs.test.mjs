// Ticket 21: the reading page puts failing runs first with the grader's reasons, annotations round-trip keyed by
// (run_id, head) with the later line winning, and the filters pick runs by status, failing part, mode, tool and case.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { annotation, annotationLine, annotationOf, filterRuns, parseAnnotations, readBatch, readPage, sliceLine } from '../e1/runlogs.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

const folder = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const script = fileURLToPath(new URL('../scripts/e1-runlogs.mjs', import.meta.url));
const runs = await readBatch(folder, { keys: JSON.parse(readFileSync(keysPath, 'utf8')), rows: loadDaily() });
const [failing, passing] = runs;
const dir = mkdtempSync(join(tmpdir(), 'e1-runlogs-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a batch reads failing runs first, each graded with its reasons', () => {
  assert.deepEqual(runs.map(r => [r.status, r.verdict.pass]), [['no_action', false], ['proposed', true]]);
  assert.deepEqual(failing.verdict.reasons, ['no_action']);
  assert.match(failing.head, /^[0-9a-f]{64}$/);
  assert.ok(passing.tools.includes('propose'));
});

test('annotations round-trip, keyed by run and head, and a later line wins', () => {
  const first = annotation(failing, { step: 'read_signals', mode: 'stops-early', faithful: 'no', note: 'never read the orders' });
  const later = annotation(failing, { step: 'candidate_causes' });
  const otherBytes = annotation({ ...failing, head: 'f'.repeat(64) }, { step: 'price' });
  const parsed = parseAnnotations([first, otherBytes, later].map(annotationLine).join(''));
  assert.deepEqual(parseAnnotations(annotationLine(first)).get(`${failing.run_id} ${failing.head}`), first);
  assert.deepEqual(annotationOf(parsed, failing), later);
  assert.equal(parsed.size, 2, 'another head of the same run is another key');
  assert.equal(first.faithful, false);
});

test('an annotation refuses an unknown step, a loose mode or a faithful that is not yes or no', () => {
  assert.throws(() => annotation(failing, { step: 'guess' }), /--step is one of/);
  assert.throws(() => annotation(failing, { step: 'price', mode: 'Wrong Cause' }), /--mode is a short label/);
  assert.throws(() => annotation(failing, { step: 'price', faithful: 'true' }), /--faithful is yes or no/);
  assert.throws(() => annotation({ ...failing, head: null }, { step: 'price' }), /no head/);
  assert.throws(() => parseAnnotations('{"run_id":"x"}\n'), /no run_id and head/);
});

test('the filters pick runs by status, failing part, mode, tool and case', () => {
  const notes = parseAnnotations(annotationLine(annotation(failing, { step: 'read_signals', mode: 'stops-early' })));
  const ids = filter => filterRuns(runs, filter, notes).map(r => r.run_id);
  assert.deepEqual(ids({ status: 'proposed' }), [passing.run_id]);
  assert.deepEqual(ids({ part: 'no_action' }), [failing.run_id]);
  assert.deepEqual(ids({ mode: 'stops-early' }), [failing.run_id]);
  assert.deepEqual(ids({ tool: 'propose' }), [passing.run_id]);
  assert.deepEqual(ids({ case: 'dev-05' }), runs.map(r => r.run_id));
  assert.deepEqual(ids({ case: 'dev-01' }), []);
  assert.match(sliceLine(failing, notes), /fail: no_action {2}\| {2}step read_signals · mode stops-early$/);
});

test('the page lists the failing run first, with its reasons, annotation and full record, and escapes the note', () => {
  const notes = parseAnnotations(annotationLine(annotation(failing, { step: 'read_signals', note: '<b>skipped</b>' })));
  const html = readPage('fixture', runs, notes);
  const at = id => html.indexOf(`<article id="${id}">`);
  assert.ok(at(failing.run_id) > 0 && at(failing.run_id) < at(passing.run_id));
  assert.match(html, /1 of 2 scored runs fail · 1 annotated/);
  assert.match(html, /<th>Verdict<\/th><td>fail: no_action<\/td>/);
  assert.match(html, /&lt;b&gt;skipped&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>skipped<\/b>/);
  assert.match(html, /<h2>Turn 1<\/h2>/);
  assert.doesNotMatch(html, /This batch has no results file yet/, 'the page draws its own grade');
});

test('the CLI annotates a run and the query reads the annotation back', () => {
  const file = join(dir, 'annotations.jsonl');
  const cli = (...args) => spawnSync(process.execPath, [script, ...args, '--dir', folder, '--annotations', file], { encoding: 'utf8' });
  const wrote = cli('annotate', failing.run_id, '--step', 'read_signals', '--mode', 'stops-early', '--faithful', 'yes');
  assert.equal(wrote.status, 0, wrote.stderr);
  const queried = cli('fixture', '--mode', 'stops-early');
  assert.equal(queried.status, 0, queried.stderr);
  assert.match(queried.stdout, new RegExp(`^${failing.run_id} .*step read_signals · mode stops-early · faithful yes\\n1 of 2 logs`, 'm'));
  assert.equal(cli('annotate', failing.run_id, '--step', 'nowhere').status, 1);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 1, 'a refused annotation writes nothing');
});

test('a log that breaks cardinality is graded as a harness_error fail and read first', async () => {
  const cut = join(dir, 'cut');
  mkdirSync(cut);
  copyFileSync(join(folder, 'batch.json'), join(cut, 'batch.json'));
  copyFileSync(join(folder, 'no-action.jsonl'), join(cut, 'no-action.jsonl'));
  // The proposed run without its closing line: its chain still holds, its cardinality does not.
  const lines = readFileSync(join(folder, 'proposed.jsonl'), 'utf8').trimEnd().split('\n');
  writeFileSync(join(cut, 'proposed.jsonl'), `${lines.slice(0, -1).join('\n')}\n`);
  const read = await readBatch(cut, { keys: JSON.parse(readFileSync(keysPath, 'utf8')), rows: loadDaily() });
  assert.deepEqual(read.map(r => [r.run_id, r.status, r.verdict.pass]),
    [[passing.run_id, 'harness_error', false], [failing.run_id, 'no_action', false]]);
  assert.match(readPage('fixture', read), /fail: harness_error/);
});

test('the CLI refuses an option of the other form', () => {
  const run = spawnSync(process.execPath, [script, 'fixture', '--dir', folder, '--step', 'price'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /--step is not an option of a batch query/);
});
