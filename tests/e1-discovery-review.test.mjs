import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../e1/canonical.mjs';
import { sha256, verifyChain, ZERO } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-discovery.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const first = { decision: 'no', impression: 'Keep <this> first.' };
const trace = { ...first, observation: 'I checked the calls.', problem: 'Cannot verify', impact: 'I would wait.' };
const fields = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
const hidden = /Action grade|Simulated decision|48-hour watch|fixed_rule|verification_mismatch|watch_window|reasoning_content|dev-05|\/compare\//;
const events = file => verifyChain(readFileSync(file, 'utf8')).events;
function rewrite(file, rows) {
  let prev = ZERO;
  const lines = rows.map((e, seq) => {
    const line = canonicalJson({ ...e, seq, prev });
    prev = sha256(line);
    return line;
  });
  writeFileSync(file, lines.join('\n') + '\n');
  return prev;
}

async function reader(t) {
  const dir = mkdtempSync(join(tmpdir(), 'discovery-')), folder = join(dir, 'batch');
  cpSync(fixtures, folder, { recursive: true });
  const file = join(folder, 'proposed.jsonl'), other = join(folder, 'no-action.jsonl');
  const open = () => main(['fixture', '--review', '--from', folder], { notesDir: dir });
  let app = await open();
  const close = () => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); });
  t.after(async () => { await close(); rmSync(dir, { recursive: true, force: true }); });
  const get = path => fetch(app.url + path);
  const page = async path => (await get(path)).text();
  const post = (path, data, origin = app.url) => fetch(app.url + path,
    { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams(data) });
  const save = async (path, data) => post(path, { ...fields(await page(path)), ...data });
  return { file, other, db: join(dir, 'fixture.sqlite'), page, get, post, save,
    restart: async () => { await close(); app = await open(); } };
}

test('a first impression opens only this trace, survives correction and restart, and cannot be silently replaced', async t => {
  const r = await reader(t), initial = await r.page('/1'), input = { ...fields(initial), ...first };
  assert.match(initial, /<h1>Revenue fell[\s\S]*Proposed fix[\s\S]*<details class="impression"><summary>Record first impression<\/summary><section><form[\s\S]*Your first impression[\s\S]*<\/form>[\s\S]*Resume review/);
  assert.match(initial, /Your first impression/);
  assert.doesNotMatch(initial, /Could you safely decide what to do/);
  assert.doesNotMatch(initial, /Tool history|name="observation"|name="problem"|First observable|<pre>/);
  assert.doesNotMatch(initial, hidden);
  assert.equal((await r.get('/compare/1')).status, 403);
  assert.equal((await r.post('/1', input, 'https://example.org')).status, 403);
  assert.equal((await r.post('/1', { ...input, impression: ' ' })).status, 409);
  assert.equal((await r.post('/1', { ...input, decision: 'maybe' })).status, 409);
  assert.equal((await r.post('/2', input)).status, 409);
  assert.equal(await (await r.post('/1', input)).text(), '/1#trace');
  await r.restart();
  assert.equal((await r.post('/1', input)).status, 200);
  assert.equal((await r.post('/1', { ...input, decision: 'yes' })).status, 409);
  const after = await r.page('/');
  assert.match(after, /Tool history/);
  assert.doesNotMatch(after, /Record first impression/);
  assert.match(after, /Keep &lt;this&gt; first/);
  assert.doesNotMatch(after, hidden);
  assert.equal(fields(after).revision, '1');
  assert.equal((await r.save('/1', first)).status, 409);
  assert.equal(await (await r.save('/1', trace)).text(), '/2');
  assert.equal((await r.save('/1', { ...trace, decision: 'yes', impression: 'A correction' })).status, 200);
  await r.restart();
  const history = await r.page('/1');
  assert.equal(fields(history).revision, '3');
  assert.match(history, /First impression[\s\S]*no[\s\S]*Keep &lt;this&gt; first[\s\S]*A correction/);
  assert.match(history, /I would wait/);
  assert.equal(new URL((await r.get('/')).url).pathname, '/2');
});

test('no-proposal notes carry no decision, and only the complete batch can compare the exact runs', async t => {
  const r = await reader(t), original = readFileSync(r.file);
  await r.save('/1', first);
  await r.save('/1', trace);
  assert.equal((await r.get('/compare/1')).status, 403);
  const other = await r.page('/2');
  assert.match(other, /No proposal to decide/);
  assert.match(other, /Tool history/);
  assert.doesNotMatch(other, /name="decision"|name="impression"|Could you safely|<select/);
  assert.doesNotMatch(other, hidden);
  assert.equal((await r.save('/2', trace)).status, 409);
  const note = { ...fields(other), observation: 'Run ended here' };
  assert.equal((await r.post('/2', note)).status, 200);
  assert.equal((await r.post('/2', note)).status, 200);
  await r.restart();
  assert.equal(fields(await r.page('/2')).revision, '1');
  assert.match(await r.page('/1'), /Compare outcomes/);
  const compared = await r.page('/compare/1');
  assert.equal(compared.match(/<h1>/g).length, 1);
  assert.match(compared, /First impression[\s\S]*Tool history[\s\S]*Action grade[\s\S]*Simulated decision[\s\S]*Execution[\s\S]*Landed[\s\S]*48-hour watch[\s\S]*Day 2/);
  assert.doesNotMatch(compared, /<form|<button|name="decision"/);
  assert.match(await r.page('/compare/2'), /First observation[\s\S]*No decision[\s\S]*No watch recorded/);
  assert.deepEqual(readFileSync(r.file), original);
  const changed = events(r.other);
  changed.splice(-2, 0, { type: 'call_intent', tool: 'store_revenue', clock: 0, arguments: '{}' },
    { type: 'call_outcome', intent: changed.length - 2, ran: false, shown: false });
  rewrite(r.other, changed);
  assert.equal((await r.get('/compare/1')).status, 409);
  await r.restart();
  assert.equal((await r.get('/compare/1')).status, 403);
  await r.save('/2', { observation: 'Reviewed the replacement' });
  assert.match(await r.page('/compare/2'), /Excluded from grading[\s\S]*Not scored/);
});

test('a changed head blocks stale writes and cannot inherit an earlier judgment after restart', async t => {
  const r = await reader(t);
  await r.save('/1', first);
  const input = { ...fields(await r.page('/1')), ...trace };
  const changed = events(r.file);
  changed.at(-1).extra = 'new bytes';
  rewrite(r.file, changed);
  assert.equal((await r.post('/1', input)).status, 409);
  assert.equal((await r.get('/1')).status, 409);
  await r.restart();
  const fresh = await r.page('/1');
  assert.equal(fields(fresh).revision, '0');
  assert.doesNotMatch(fresh, /Tool history|Keep &lt;this/);
  assert.equal((await r.post('/1', input)).status, 409);
});

test('an interrupted insert rolls back, leaves the trace closed and permits an exact retry', async t => {
  const r = await reader(t), db = new DatabaseSync(r.db);
  const input = { ...fields(await r.page('/1')), ...first };
  try {
    db.exec("CREATE TRIGGER interrupt AFTER INSERT ON notes_v1 BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
    assert.equal((await r.post('/1', input)).status, 409);
    assert.equal(db.prepare('SELECT count(*) AS n FROM notes_v1').get().n, 0);
    assert.doesNotMatch(await r.page('/1'), /Tool history/);
    db.exec('DROP TRIGGER interrupt');
  } finally { db.close(); }
  await r.restart();
  assert.equal((await r.post('/1', input)).status, 200);
  assert.match(await r.page('/1'), /Tool history/);
});

test('exhausted restarts show both attempts including failed calls, with no decision label', async t => {
  const r = await reader(t), [header] = events(r.other);
  const attempt = (header, tool) => [header, { type: 'call_intent', tool, arguments: '{bad' },
    { type: 'call_outcome', intent: 1, ran: true, shown: false, harness_error: 'timeout' },
    { type: 'stamp', status: 'crashed', fixed: 'not_run(crashed)', landed: 'not_run(crashed)', realised: 'not_run(crashed)' },
    { type: 'closed', status: 'crashed' }];
  const head = rewrite(r.other, attempt(header, 'first_tool'));
  rewrite(join(r.other, '../restart.jsonl'), attempt({ ...header, attempt: 2, run_id: header.run_id + '-a2',
    restart_of: { run_id: header.run_id, head } }, 'second_tool'));
  await r.restart();
  const html = await r.page('/2');
  assert.match(html, /Both attempts[\s\S]*first_tool[\s\S]*timeout[\s\S]*second_tool[\s\S]*\{bad/);
  assert.doesNotMatch(html, /name="decision"/);
  assert.equal((await r.save('/2', { observation: 'Both timed out' })).status, 200);
});
