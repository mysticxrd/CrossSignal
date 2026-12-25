// Ticket 21: the query CLI and reading page over the committed fixture batch (one proposed pass, one no_action fail).
// Annotations round-trip, a later line for the same (run_id, head) wins, failing runs come first, every filter keeps
// only its runs, and the batch folder is never written.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../e1/canonical.mjs';
import { annotation, filterRows, mayMatch, readAnnotations, renderSlice, runRows } from '../e1/runlogs.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-runlogs.mjs';
import { gradedLogs } from '../scripts/e1-watch-table.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const PASS = 'dev-05-r1-47a98421c401', FAIL = 'dev-05-r2-9fc7e56b571d';
const headOfFile = name => verifyChain(readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')).head;
const logs = await gradedLogs(fixtures);

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-runlogs-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, notes: join(dir, 'annotations.jsonl') };
}
const cli = (args, notes) => main([...args, '--from', fixtures, '--annotations', notes]);

test('an annotation round-trips, keyed by run id and the log head', async t => {
  const { notes } = temp(t), before = readdirSync(fixtures);
  const said = await cli(['annotate', FAIL, '--step', 'candidate_causes', '--mode', 'stops-early', '--faithful', 'no', '--note', 'never read <orders> & "messages"'], notes);
  assert.match(said[0], new RegExp(`${FAIL} at head ${headOfFile('no-action').slice(0, 12)} annotated`));
  const line = JSON.parse(readFileSync(notes, 'utf8'));
  assert.deepEqual(line, { run_id: FAIL, head: headOfFile('no-action'), step: 'candidate_causes', mode: 'stops-early', faithful: false,
    note: 'never read <orders> & "messages"' });
  assert.deepEqual(readAnnotations(notes).get(`${FAIL}|${line.head}`), line);
  assert.deepEqual(readdirSync(fixtures), before);
});

test('a later line for the same run and head wins; another head is another key', async t => {
  const { notes } = temp(t);
  await cli(['annotate', FAIL, '--step', 'read_signals', '--mode', 'first-guess'], notes);
  await cli(['annotate', FAIL, '--step', 'propose', '--faithful', 'yes'], notes);
  writeFileSync(notes, `${readFileSync(notes, 'utf8')}${JSON.stringify({ run_id: FAIL, head: 'f'.repeat(64), step: 'price', mode: null, faithful: null, note: null })}\n`);
  const read = readAnnotations(notes);
  assert.equal(read.size, 2);
  assert.deepEqual(read.get(`${FAIL}|${headOfFile('no-action')}`), { run_id: FAIL, head: headOfFile('no-action'), step: 'propose', mode: null, faithful: true, note: null });
  // The runs read only the annotation of their own head.
  assert.equal(runRows(logs, read).find(r => r.run_id === FAIL).annotation.step, 'propose');
});

test('an annotation outside the steps, a malformed mode or faithful, or an unknown run is refused', async t => {
  const { notes } = temp(t);
  assert.throws(() => annotation({ run_id: FAIL, head: 'x', step: 'guess' }), /--step is one of read_signals/);
  assert.throws(() => annotation({ run_id: FAIL, head: 'x', step: 'price', mode: 'Has Spaces' }), /--mode is a lower-case label/);
  assert.throws(() => annotation({ run_id: FAIL, head: 'x', step: 'price', faithful: 'maybe' }), /--faithful is yes or no/);
  await assert.rejects(cli(['annotate', 'dev-99-r1-000000000000', '--step', 'price'], notes), /no run log dev-99-r1-000000000000/);
  await assert.rejects(cli(['annotate', '--step', 'price'], notes), /usage:/);
  await assert.rejects(main(['annotate', FAIL, '--batch', '../x', '--step', 'price']), /--batch is letters/);
  // The batch name keys the annotations file and the grade, so it must be the logs' own.
  await assert.rejects(cli(['dev-1'], notes), /is batch fixture's, not dev-1's/);
  writeFileSync(notes, '{"run_id":\n');
  await assert.rejects(cli(['fixture'], notes), /line 1 is not JSON/);
});

test('failing runs come first, in the slice and on the page', async t => {
  const { dir, notes } = temp(t), out = join(dir, 'page.html');
  await cli(['annotate', PASS, '--step', 'none', '--note', 'thin <pass>'], notes);
  const lines = await cli(['fixture', '--read', '--out', out], notes);
  assert.equal(lines[0], [`2 of 2 runs`, `${FAIL}  dev-05  no_action  fail (no_action)  0 tools called  not annotated`,
    `${PASS}  dev-05  proposed  pass  2 tools called  step none`].join('\n'));
  const page = readFileSync(out, 'utf8');
  assert.ok(page.indexOf(`<article id="${FAIL}">`) < page.indexOf(`<article id="${PASS}">`));
  // Each run is the replay's own record (turns, proposal, grade), and the owner's note is escaped.
  assert.equal(page.match(/<h2>Grade<\/h2>/g).length, 2);
  assert.match(page, /<h2>Turn 1<\/h2>/);
  assert.match(page, /thin &lt;pass&gt;/);
  assert.match(page, /The model&#39;s private reasoning|<h2>Proposal<\/h2>/);
});

test('each filter keeps only its runs', async t => {
  const { notes } = temp(t);
  await cli(['annotate', FAIL, '--step', 'read_signals', '--mode', 'stops-early'], notes);
  const rows = runRows(logs, readAnnotations(notes)), ids = filter => filterRows(rows, filter).map(r => r.run_id);
  assert.deepEqual(ids({ status: 'no_action' }), [FAIL]);
  assert.deepEqual(ids({ status: 'proposed' }), [PASS]);
  assert.deepEqual(ids({ part: 'no_action' }), [FAIL]);
  assert.deepEqual(ids({ part: 'wrong_cause' }), []);
  assert.deepEqual(ids({ mode: 'stops-early' }), [FAIL]);
  assert.deepEqual(ids({ tool: 'store_revenue' }), [PASS]);
  assert.deepEqual(ids({ case: 'dev-05' }), [FAIL, PASS]);
  assert.deepEqual(ids({ case: 'dev-01' }), []);
  assert.deepEqual(ids({ case: 'dev-05', status: 'proposed' }), [PASS]);
  const lines = await cli(['fixture', '--tool', 'store_revenue'], notes);
  assert.match(lines[0], new RegExp(`^1 of 2 runs\\n${PASS} `));
});

// A copy of the fixture batch whose proposed run lost its closing line (its chain holds, its cardinality does not),
// plus an empty log a dying writer could leave.
function tornBatch(t) {
  const { dir, notes } = temp(t);
  for (const f of ['batch.json', 'no-action.jsonl']) copyFileSync(join(fixtures, f), join(dir, f));
  const lines = readFileSync(join(fixtures, 'proposed.jsonl'), 'utf8').trimEnd().split('\n');
  writeFileSync(join(dir, 'proposed.jsonl'), `${lines.slice(0, -1).join('\n')}\n`);
  writeFileSync(join(dir, 'empty.jsonl'), '');
  return { dir, notes };
}

test('a log that breaks cardinality reads first as a harness_error fail; an empty log is left out and named', async t => {
  const { dir, notes } = tornBatch(t), out = join(dir, 'read.html');
  const lines = await main(['fixture', '--read', '--from', dir, '--annotations', notes, '--out', out]);
  assert.match(lines[0], new RegExp(`^2 of 2 runs\n${PASS}  dev-05  harness_error  fail \\(harness_error\\)`));
  assert.ok(lines.includes('left out empty.jsonl: invalid_log: the file holds no events'));
  const html = readFileSync(out, 'utf8');
  assert.match(html, /Left out, unreadable: empty\.jsonl \(invalid_log: the file holds no events\)/);
  assert.match(html, /<p>Broken log: /);
});

// The proposed run as another run, `edit` applied to its events and its hash chain made whole again.
function rechained(runId, edit) {
  const { events } = verifyChain(readFileSync(join(fixtures, 'proposed.jsonl'), 'utf8'));
  events[0].run_id = runId;
  edit(events);
  let prev = events[0].prev;
  return events.map(e => { const line = canonicalJson({ ...e, prev }); prev = sha256(line); return `${line}\n`; }).join('');
}

test('a run the filters rule out is not graded, and every run they keep still is', async t => {
  const { dir } = tornBatch(t), { notes } = temp(t);
  // Two broken logs that still close as proposed: one has a second header, one's proposal names no propose call.
  writeFileSync(join(dir, 'closed.jsonl'), rechained('dev-05-r3-closed', events => { events[1].type = 'header'; }));
  writeFileSync(join(dir, 'clock.jsonl'), rechained('dev-05-r4-clock', events => { events.find(e => e.type === 'proposal').intent = 4; }));
  await cli(['annotate', FAIL, '--step', 'propose', '--mode', 'stops-early'], notes);
  const said = readAnnotations(notes), all = runRows(await gradedLogs(dir, { onUnreadable() {} }), said);
  for (const [filters, kept] of [[{}, 4], [{ status: 'harness_error' }, 3], [{ status: 'proposed' }, 0], [{ mode: 'stops-early' }, 1],
    [{ tool: 'propose' }, 3], [{ case: 'dev-05' }, 4], [{ part: 'harness_error', tool: 'propose' }, 3]]) {
    const rows = filterRows(all, filters);
    assert.equal(rows.length, kept);
    assert.ok(rows.every(r => mayMatch(filters, said)(r.events)), JSON.stringify(filters));
  }
  // Arguments that are not JSON make a replay throw, so the CLI finishes only by skipping that run; it still counts it.
  writeFileSync(join(dir, 'throws.jsonl'), rechained('dev-05-r5-throws', events => { events.find(e => e.type === 'call_intent').arguments = '{'; }));
  await assert.rejects(gradedLogs(dir, { only: 'throws.jsonl' }), SyntaxError);
  assert.deepEqual(await main(['fixture', '--status', 'no_action', '--from', dir, '--annotations', notes]),
    [renderSlice(filterRows(all, { status: 'no_action' }), 5), 'left out empty.jsonl: invalid_log: the file holds no events']);
});

test('without onUnreadable, e1:watch still refuses an unreadable log', async t => {
  const { dir } = tornBatch(t);
  await assert.rejects(gradedLogs(dir), /the file holds no events/);
});

test('the page shows the rupees priced against the key and the evidence seen', async t => {
  const { dir, notes } = temp(t), out = join(dir, 'read.html');
  await cli(['fixture', '--read', '--out', out], notes);
  const html = readFileSync(out, 'utf8');
  assert.match(html, /<p>Recoverable: ₹[\d,.]+ priced \([a-z ]+\), ₹[\d,.]+ expected<\/p>/);
  assert.match(html, /<p>Evidence seen: \d+ of \d+ groups/);
});
