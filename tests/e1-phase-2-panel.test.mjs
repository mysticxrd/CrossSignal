import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { text as body } from 'node:stream/consumers';
import test from 'node:test';
import { main, openPanel } from '../scripts/e1-phase-2.mjs';
import { openPhase2 } from '../e1/phase-2-check.mjs';
import { decide, hiddenFields } from './fixtures/e1-comparison-host.mjs';
import { PLANTED } from './fixtures/e1-judgment-host.mjs';
import { inventedPhase2 } from './fixtures/e1-phase-2-files.mjs';
import { filled, post, stopped } from './fixtures/e1-sheet-host.mjs';

const folder = mkdtempSync(join(tmpdir(), 'phase-2-panel-'));
const { files, runs, discover } = await inventedPhase2(folder);
const print = /^Fingerprint ([a-f0-9]{64})$/m.exec(main([], { files, discover }))[1];
// Every panel is stopped at the end, also one that a failing test opened by mistake.
const opened = [], open = async (args = ['--open', print], port = 0) => opened[opened.push(await openPanel(args, { files, discover, port })) - 1];
test.after(async () => {
  for (const { server } of opened) if (server.listening) await stopped(server);
  rmSync(folder, { recursive: true, force: true });
});
const bytes = (skip = []) => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).filter(path => !skip.includes(path)).map(path => [path, readFileSync(path, 'base64')]));
// A new connection each time. fetch would reuse one that the stopped panel had closed.
const text = async (url, status = 200) => {
  const response = await new Promise((ok, fail) => get(url, { agent: false }, ok).on('error', fail));
  assert.equal(response.statusCode, status, url);
  return body(response);
};

test('a wrong, outdated or missing fingerprint opens nothing', async () => {
  const before = bytes(), sheet = readFileSync(files.sheet, 'utf8'), refusal = /^Error: That is not the fingerprint of these files\. Nothing was opened\./;
  for (const args of [[], ['--open', ''], ['--open', print.slice(1)], ['--open', 'f'.repeat(64)]]) await assert.rejects(open(args), refusal);
  await assert.rejects(open(['--open']), /argument missing/);
  writeFileSync(files.sheet, sheet.replace('Invented doubt', 'Another doubt'));
  try { await assert.rejects(open(), refusal); } finally { writeFileSync(files.sheet, sheet); }
  assert.deepEqual(bytes(), before);
});

test('the originals are opened read-only, so a direct write to them is refused', t => {
  const prepare = t.mock.method(DatabaseSync.prototype, 'prepare');
  const { inputs, close } = openPhase2(discover, files);
  inputs.results();
  const handles = new Set(prepare.mock.calls.map(call => call.this));
  prepare.mock.restore();
  // The judgment file is closed again after the check, so only the two originals are still open.
  const live = [...handles].filter(db => { try { db.prepare('SELECT 1'); return true; } catch { return false; } });
  assert.equal(live.length, 2);
  for (const db of live) assert.throws(() => db.exec('CREATE TABLE written (x)'), /readonly/);
  close();
});

test('the panel opens, reveals and saves on request only, and opens again at the same address', async () => {
  const before = bytes(), originals = bytes([files.judgments]);
  let { server, url, text: said } = await open();
  try {
    const port = Number(new URL(url).port);
    assert.match(said, /^12 investigations match .*\nRevealed 1 · final judgments 0 .*\nSheet: .*\nPanel open at http:\/\/127\.0\.0\.1:\d+\. Ctrl\+C stops it\. What you saved stays saved\.$/);
    for (let n = 1; n <= 12; n++) assert.equal((await text(`${url}/${n}`)).includes('Filled in from your sheet'), n === 1);
    assert.deepEqual(bytes(), before, 'opening and reading change no file');

    await assert.rejects(open(undefined, port), { message: `The panel is already open at http://127.0.0.1:${port}, or another program uses that address. Nothing was opened.` });
    await decide(url, 2, 1);
    assert.equal((await post(url, 2, filled(await text(url + '/2')))).status, 200);
    const saved = await text(url + '/2');
    assert.match(saved, /1 of 12 pairs adjudicated/);
    assert.deepEqual(bytes([files.judgments]), originals, 'a reveal and a save change only the judgment file');

    // Stopped and started again with the same fingerprint, the save is there and nothing is revealed twice.
    await stopped(server);
    ({ server, url, text: said } = await open(undefined, port));
    assert.equal(Number(new URL(url).port), port);
    assert.match(said, /^Revealed 2 · final judgments 1 · outcomes unopened$/m);
    assert.equal(await text(url + '/2'), saved);
  } finally { await stopped(server); }
});

test('a planted outcome is in the run logs, and in no page, message or error', async () => {
  const hidden = new RegExp(`${PLANTED}|not_run|invented-\\d`), logs = runs.map(({ path }) => readFileSync(path, 'utf8'));
  assert.deepEqual(logs.map(log => log.includes(PLANTED)), runs.map((_, i) => i < 8));
  assert.ok(logs.slice(8).every(log => log.includes('not_run')));
  assert.ok([...discover().caseByRun.values()].every(name => hidden.test(name)));
  const { server, url, text: said } = await open(), seen = [said];
  try {
    for (const path of ['/outcomes', '/outcome', '/1/outcomes', '/report']) assert.equal(await text(url + path, 404), 'Not found');
    for (let n = 1; n <= 12; n++) {
      seen.push(await text(`${url}/${n}`));
      if (seen.at(-1).includes('data-stage="reveal"')) await decide(url, n, 1);
      seen.push(await text(`${url}/${n}`));
      assert.ok(!seen.at(-1).includes('data-stage="reveal"'));
      const stale = await fetch(`${url}/${n}`, { method: 'POST', headers: { origin: url },
        body: new URLSearchParams({ ...hiddenFields(seen.at(-1)), stage: 'final', revision: '9' }) });
      assert.equal(stale.status, 409);
      seen.push(await stale.text());
    }
    // A damaged log makes the page and the next start fail. Neither says what was in it.
    writeFileSync(runs[4].path, logs[4].replace(PLANTED, PLANTED + ' changed'));
    seen.push(await (await fetch(url + '/5')).text());
    await assert.rejects(open(undefined, 0), error => seen.push(error.message) > 0);
  } finally {
    writeFileSync(runs[4].path, logs[4]);
    await stopped(server);
  }
  assert.equal(seen.length, 1 + 12 * 3 + 2);
  for (const page of seen) assert.doesNotMatch(page, hidden);
});
