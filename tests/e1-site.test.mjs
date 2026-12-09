// Ticket 30b, the route test: `npm run e1:site` draws /e1 from committed files only, in a temporary checkout holding
// the fixture batch. The index lists every run and links exactly the published ones; a log not bound to its stamped
// manifest refuses the whole site and writes nothing; `--check` fails on an edited, a stale and an extra page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { newProof, sha256, writeOts } from '../db/ots.mjs';
import { exportBatch } from '../e1/export.mjs';
import { batchResults, renderResults } from '../e1/results.mjs';
import { MAX_BYTES, siteFiles } from '../e1/site.mjs';
import { runView } from '../e1/view-run.mjs';
import { checkSection } from '../e1/view-check.mjs';
import { runHtml } from '../e1/view-run-html.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { committedInputs } from '../scripts/e1-result-block.mjs';
import { main } from '../scripts/e1-site.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const fixtures = join(repo, 'tests/fixtures/e1-runlogs/v1');
const exported = exportBatch(fixtures);
const [first, second] = JSON.parse(exported.manifest).runs.map(r => r.run_id);
const results = renderResults(await batchResults(fixtures, { keys: JSON.parse(readFileSync(keysPath, 'utf8')), rows: loadDaily(),
  manifest: JSON.parse(exported.manifest) }));

// Writes `manifest` with a proof made for its bytes (a pending calendar, as the export's --stamp leaves it).
function stamp(root, manifest) {
  const path = join(root, 'reports/e1/runlogs-fixture.json'), digest = sha256(Buffer.from(manifest));
  const { tree, tip } = newProof(digest, Buffer.alloc(16, 1));
  tip.attestations.push({ kind: 'pending', uri: 'https://alice.calendar.opentimestamps.org' });
  writeFileSync(path, manifest);
  writeFileSync(`${path}.ots`, writeOts(digest, tree));
}

// A checkout with the result block's inputs, the fixture batch exported and stamped, its results file, and nothing
// published yet.
function checkout(t) {
  const root = mkdtempSync(join(tmpdir(), 'e1-site-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ['e1/preregistration.json', 'e1/preregistration.sha256', 'e1/ledger-corrections.jsonl', 'reports/e1/scoreboard.json'])
    cpSync(join(repo, path), join(root, path));
  stamp(root, exported.manifest);
  writeFileSync(join(root, 'reports/e1/results-fixture.json'), results);
  mkdirSync(join(root, 'outputs/e1-export/fixture'), { recursive: true });
  for (const f of exported.files) writeFileSync(join(root, 'outputs/e1-export/fixture', f.name), f.text);
  return root;
}

// Every file in the checkout with its sha256, to show that a refusal wrote nothing.
function snapshot(root) {
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name))
    : [`${relative(root, join(dir, e.name))} ${createHash('sha256').update(readFileSync(join(dir, e.name))).digest('hex')}`]);
  return walk(root).sort();
}
const page = (root, path) => readFileSync(join(root, 'public/e1', path), 'utf8');

test('the index lists every run of the batch and links exactly the published ones', t => {
  const root = checkout(t);
  assert.deepEqual(main([], { root }), ['public/e1/index.html: written']);
  for (const id of [first, second]) assert.match(page(root, 'index.html'), new RegExp(`<li>${id} · dev-05 · repeat \\d · [\\w ]+ · .* · not published</li>`));
  assert.match(page(root, 'index.html'), /Manifest <a href="https:\/\/github.com\/mysticxrd\/CrossSignal\/blob\/main\/reports\/e1\/runlogs-fixture.json">/);
  assert.match(page(root, 'index.html'), /sent to the calendars, Bitcoin pending/);

  assert.deepEqual(main(['--add', 'fixture', first], { root }),
    [`public/e1/fixture/${first}.jsonl: published`, `public/e1/fixture/${first}.html: written`, 'public/e1/index.html: written']);
  const index = page(root, 'index.html');
  assert.match(index, new RegExp(`<li><a href="fixture/${first}">${first}</a> · dev-05 · repeat 1 · proposed · pass yes · thin yes · coverage \\d+/\\d+ · 1 call · \\$0\\.0000 · replay</li>`));
  assert.match(index, new RegExp(`<li>${second} · .* · not published</li>`));
  // The replay is the 30a page of the published bytes, graded from the batch's results file, with a way back and the
  // 30c check against this batch's manifest entry and proof.
  const log = exported.files.find(f => f.name === `${first}.jsonl`).text;
  assert.equal(page(root, `fixture/${first}.jsonl`), log);
  const replay = page(root, `fixture/${first}.html`), base = 'https://raw.githubusercontent.com/mysticxrd/CrossSignal/main/reports/e1/runlogs-fixture.json';
  const check = checkSection({ batch: 'fixture', entry: JSON.parse(exported.manifest).runs[0],
    proof: readFileSync(join(root, 'reports/e1/runlogs-fixture.json.ots')), manifestUrl: base, proofUrl: `${base}.ots` });
  assert.equal(replay, runHtml(runView(verifyChain(log).events, { results: JSON.parse(results) }),
    { nav: `<p><a href="../">All runs</a> · <a href="${first}.jsonl">the masked log</a></p>${check}` }));
  assert.match(replay, /Graded after the run by code \(grader [0-9a-f]{12}\)/);

  assert.deepEqual(main(['--check'], { root }), ['public/e1/: 2 page(s) match']);
  assert.deepEqual(main([], { root }), ['public/e1/: unchanged']);
  assert.deepEqual(main(['--add', 'fixture', first], { root }), ['public/e1/: unchanged']);
});

test('a log not bound to its stamped manifest refuses the whole site and writes nothing', t => {
  const manifest = JSON.parse(exported.manifest), entry = manifest.runs[0];
  const restamp = edit => root => { const m = structuredClone(manifest); edit(m); stamp(root, `${JSON.stringify(m, null, 2)}\n`); };
  const source = root => join(root, 'outputs/e1-export/fixture', `${first}.jsonl`);
  const cases = [
    ['a broken chain', root => writeFileSync(source(root), readFileSync(source(root), 'utf8').replace('"seq":3', '"seq":4')), /breaks its hash chain at seq 3/],
    ['another sha256', restamp(m => { m.runs[0].masked.sha256 = '0'.repeat(64); }), /is not the bytes its manifest names/],
    ['another head', restamp(m => { m.runs[0].masked.head = '0'.repeat(64); }), /does not end at the head its manifest names/],
    // The results file graded the run the manifest no longer lists, so it goes too: the log's own refusal is the one shown.
    ['an unlisted run', root => { restamp(m => { m.runs = m.runs.filter(r => r !== m.runs[0]); })(root); rmSync(join(root, 'reports/e1/results-fixture.json')); }, /is not in batch fixture's manifest/],
    ['a manifest changed after its proof', root => writeFileSync(join(root, 'reports/e1/runlogs-fixture.json'),
      exported.manifest.replace(entry.status, 'no_action')), /changed after it was stamped/],
    ['a file over 25 MiB', root => writeFileSync(source(root), Buffer.alloc(MAX_BYTES + 1, 'a')), /over the 25 MiB asset limit/],
  ];
  for (const [name, spoil, refusal] of cases) {
    const root = checkout(t);
    main([], { root });
    spoil(root);
    const before = snapshot(root);
    assert.throws(() => main(['--add', 'fixture', first, second], { root }), refusal, name);
    assert.deepEqual(snapshot(root), before, `${name}: nothing written`);
  }
  const root = checkout(t);
  // A published log is never replaced: other bytes under its name are refused before anything is checked or written.
  main(['--add', 'fixture', first], { root });
  writeFileSync(source(root), exported.files.find(f => f.name === `${second}.jsonl`).text);
  const before = snapshot(root);
  assert.throws(() => main(['--add', 'fixture', first], { root }), /is already published with other bytes/);
  assert.deepEqual(snapshot(root), before);
  mkdirSync(join(root, 'public/e1/other'), { recursive: true });
  writeFileSync(join(root, 'public/e1/other/x.jsonl'), '');
  assert.throws(() => main([], { root }), /public\/e1\/other\/ has no manifest/);
  assert.throws(() => main(['--add', 'missing', first], { root }), /batch missing has no manifest/);
});

test('--check fails on an edited page, a stale page and an extra page; a write removes the extra one', t => {
  const root = checkout(t), index = join(root, 'public/e1/index.html');
  main(['--add', 'fixture', first], { root });
  const good = readFileSync(index, 'utf8');
  writeFileSync(index, good.replace('<h1>CrossSignal</h1>', '<h1>CrossSignal!</h1>'));
  assert.throws(() => main(['--check'], { root }), /public\/e1\/index.html line \d+ is not what npm run e1:site generates/);
  writeFileSync(index, good);
  const graded = join(root, 'reports/e1/results-fixture.json');
  writeFileSync(graded, results.replace('"pass": true', '"pass": false'));
  assert.throws(() => main(['--check'], { root }), new RegExp(`public/e1/fixture/${first}.html line \\d+ is not what`));
  writeFileSync(graded, results);
  writeFileSync(join(root, 'public/e1/fixture/stale.html'), 'old');
  assert.throws(() => main(['--check'], { root }), /public\/e1\/fixture\/stale.html is not a page npm run e1:site generates/);
  assert.deepEqual(main([], { root }), ['public/e1/fixture/stale.html: removed']);
  assert.equal(existsSync(join(root, 'public/e1/fixture/stale.html')), false);
  rmSync(join(root, 'public/e1/fixture', `${first}.html`));
  assert.throws(() => main(['--check'], { root }), new RegExp(`public/e1/fixture/${first}.html is missing`));
  writeFileSync(join(root, 'public/e1/notes.txt'), '');
  assert.throws(() => main([], { root }), /public\/e1\/notes.txt is neither a generated page nor a batch folder/);
  assert.equal(existsSync(join(root, 'public/e1/fixture', `${first}.html`)), false);
});

test('the index reads the results file as e1/results.mjs writes it, and refuses one for other logs', t => {
  const root = checkout(t), graded = join(root, 'reports/e1/results-fixture.json'), file = JSON.parse(results);
  const write = edit => { const f = structuredClone(file); edit(f); writeFileSync(graded, `${JSON.stringify(f, null, 2)}\n`); };
  // A run whose only log crashed: a placeholder row and the superseded log under one id are one line, the log's.
  write(f => {
    const [, row] = f.runs;
    f.superseded.push({ run_id: row.run_id, case_id: row.case_id, head: row.head, status: 'crashed', spent_micros: 7 });
    Object.assign(row, { head: null, status: 'no_counting_log', scored: false, pass: null, thin: null, coverage: null });
    f.runs[0].thin = null;
  });
  main([], { root });
  const index = page(root, 'index.html');
  assert.equal(index.split(`<li>${second}`).length, 2, 'the run is listed once');
  assert.match(index, new RegExp(`<li>${second} · dev-05 · crashed · void or crashed: not graded, its spend counts · \\$0\\.0000 · not published</li>`));
  assert.match(index, new RegExp(`<li>${first} · .* · pass yes · thin not recorded ·`));
  write(f => { f.grader_version = null; });
  main([], { root });
  assert.match(page(root, 'index.html'), /results-fixture.json<\/a>, no run graded yet<\/p>/);
  const pages = () => snapshot(root).filter(line => line.startsWith('public')), before = pages();
  for (const edit of [f => { f.batch = 'other'; }, f => { f.runs[0].head = '0'.repeat(64); }, f => { f.superseded.push({ ...f.runs[0], head: '1'.repeat(64) }); }]) {
    write(edit);
    assert.throws(() => main([], { root }), /results-fixture.json grades other logs than runlogs-fixture.json names/);
  }
  assert.deepEqual(pages(), before, 'no page written');
  // A results file whose batch name holds a dot reaches the result block too.
  writeFileSync(join(root, 'reports/e1/results-dev.1.json'), results);
  assert.equal(committedInputs(root).results.length, 2);
});

test('a replay page over the asset limit is refused, though its log is under it', () => {
  const log = exported.files.find(f => f.name === `${second}.jsonl`).text;
  const inputs = { block: committedInputs(repo), batches: [{ batch: 'fixture', manifest: exported.manifest, proof: null, results: null, logs: new Map([[second, log]]) }] };
  const size = Buffer.byteLength(siteFiles(inputs).get(`fixture/${second}.html`));
  assert.ok(size > Buffer.byteLength(log), 'the page is bigger than its log');
  assert.throws(() => siteFiles(inputs, { maxBytes: Buffer.byteLength(log) }), /fixture\/.*\.html would be over the 25 MiB asset limit/);
});

test('a withdrawn batch\'s pages are removed; a folder inside a batch folder is refused', t => {
  const root = checkout(t);
  main([], { root });
  mkdirSync(join(root, 'public/e1/old'), { recursive: true });
  writeFileSync(join(root, 'public/e1/old/x.html'), 'old');
  assert.throws(() => main(['--check'], { root }), /public\/e1\/old\/x.html is not a page/);
  assert.deepEqual(main([], { root }), ['public/e1/old/x.html: removed']);
  mkdirSync(join(root, 'public/e1/old/sub'));
  assert.throws(() => main([], { root }), /public\/e1\/old\/sub is neither a generated page nor a published log/);
});

test('text from the results file is escaped on the index', t => {
  const root = checkout(t);
  writeFileSync(join(root, 'reports/e1/results-fixture.json'), results.replaceAll('"case_id": "dev-05"', '"case_id": "<img src=x onerror=alert(1)>"'));
  main([], { root });
  const index = page(root, 'index.html');
  assert.doesNotMatch(index, /<img/);
  assert.match(index, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('the committed /e1 is what the generator draws from this checkout', () => {
  assert.match(main(['--check'])[0], /page\(s\) match/);
  assert.match(readFileSync(join(repo, 'public/e1/index.html'), 'utf8'), /<strong>Result: not yet\.<\/strong>/);
});
