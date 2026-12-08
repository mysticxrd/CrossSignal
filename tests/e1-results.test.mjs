import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { newProof, sha256, writeOts } from '../db/ots.mjs';
import { exportBatch } from '../e1/export.mjs';
import { renderResultBlock } from '../e1/result-block.mjs';
import { batchResults, renderResults, spentOf } from '../e1/results.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { committedInputs } from '../scripts/e1-result-block.mjs';
import { main } from '../scripts/e1-results.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';
import { devCases, stubBatch } from './helpers/e1-batch-case.mjs';

// Ticket 31b: a batch's run logs graded into a results file, each log bound to the export manifest's head, and the
// result block's agent line read from it. Every figure is checked against the logs themselves, never a literal.
const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const keys = JSON.parse(readFileSync(keysPath, 'utf8')), rows = loadDaily();
const fixtureManifest = () => JSON.parse(readFileSync(join(fixtures, 'export-manifest.json'), 'utf8'));
const resultsOf = (folder, manifest) => batchResults(folder, { keys, rows, manifest });
const logsIn = folder => readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl'))
  .map(f => verifyChain(readFileSync(join(folder, f), 'utf8')));

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-results-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the fixture batch grades to the same bytes twice, each run bound to its manifest head', async () => {
  const manifest = fixtureManifest(), first = await resultsOf(fixtures, manifest);
  assert.equal(renderResults(await resultsOf(fixtures, manifest)), renderResults(first));
  assert.equal(first.method, 'oracle');
  assert.deepEqual(first.runs.map(r => [r.run_id, r.head]), manifest.runs.map(r => [r.run_id, r.original.head]));
  assert.deepEqual(first.runs.map(r => [r.status, r.scored, r.pass]), [['proposed', true, true], ['no_action', true, false]]);
  // The oracle proposes without reading a record: its pass is a thin pass.
  assert.equal(first.runs[0].thin, true);
  assert.deepEqual(first.superseded, []);
});

test('a planned run with no counting log is a row not scored, so its case is held back, never lost', async t => {
  const folder = join(tempDir(t), 'fixture');
  cpSync(fixtures, folder, { recursive: true });
  const pin = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8'));
  writeFileSync(join(folder, 'batch.json'), `${JSON.stringify({ ...pin, repeats: 3 })}\n`);
  const results = await resultsOf(folder, fixtureManifest());
  assert.deepEqual(results.runs.map(r => r.repeat), [1, 2, 3]);
  const missing = results.runs.filter(r => r.head === null);
  assert.deepEqual(missing.map(r => [r.case_id, r.repeat, r.status, r.scored]), [['dev-05', 3, 'no_counting_log', false]]);
  const block = renderResultBlock({ ...committedInputs(), results: [{ ...results, method: 'agent' }] });
  assert.match(block, /, 2 runs\): pass\^3 no case scored yet · 1 case\(s\) not scored, held back/);
  writeFileSync(join(folder, 'batch.json'), JSON.stringify({ ...pin, repeats: 1 }));
  await assert.rejects(resultsOf(folder, fixtureManifest()), /the run does not match the batch plan/);
  writeFileSync(join(folder, 'batch.json'), JSON.stringify({ ...pin, card: { ...pin.card, model: 'other' } }));
  await assert.rejects(resultsOf(folder, fixtureManifest()), /recorded model differs/);
});

test('spend is the loop count on closed, else the loop charge rule over the attempt lines', () => {
  assert.equal(spentOf([{ type: 'header' }, { type: 'closed', spent_micros: 4321 }]), 4321);
  // A crash-closed log: send 1 retried (500 reserved, then settled at 120), send 2 never settled (300 kept reserved).
  const crashed = [{ type: 'header' },
    { type: 'send_attempt', intent: 1, reserved_micros: 500, settled_micros: null },
    { type: 'send_attempt', intent: 1, reserved_micros: 500, settled_micros: 120 }, { type: 'send_outcome', intent: 1, settled_micros: 120 },
    { type: 'send_attempt', intent: 2, reserved_micros: 300, settled_micros: null }, { type: 'send_outcome', intent: 2, settled_micros: null },
    { type: 'closed', status: 'crashed', dangling: [], torn: 0 }];
  assert.equal(spentOf(crashed), 920);
});

test('a log the manifest does not hold with its head, or a manifest run with no log, refuses the whole file', async () => {
  const edited = fixtureManifest();
  edited.runs[0].original.head = '0'.repeat(64);
  await assert.rejects(resultsOf(fixtures, edited), /results_refused: .*is not in the manifest with head/);
  const extra = fixtureManifest();
  extra.runs.push({ ...extra.runs[0], run_id: 'dev-05-r3-000000000000' });
  await assert.rejects(resultsOf(fixtures, extra), /lists 1 run\(s\) with no log here: dev-05-r3-000000000000/);
  const other = { ...fixtureManifest(), batch: 'other' };
  await assert.rejects(resultsOf(fixtures, other), /the manifest is batch other's/);
  const duplicate = fixtureManifest();
  duplicate.runs.push(duplicate.runs[0]);
  await assert.rejects(resultsOf(fixtures, duplicate), /lists a run more than once/);
  await assert.rejects(resultsOf(fixtures, null), /has no export manifest/);
});

function stampFixture(path, manifest) {
  const digest = sha256(Buffer.from(manifest)), { tree, tip } = newProof(digest, Buffer.alloc(16, 1));
  tip.attestations.push({ kind: 'pending', uri: 'https://alice.calendar.opentimestamps.org' });
  writeFileSync(`${path}.ots`, writeOts(digest, tree));
}

test('the command requires the stamped manifest, writes the results file and checks its bytes', async t => {
  const dir = tempDir(t), out = join(dir, 'results-fixture.json'), manifest = join(dir, 'runlogs-fixture.json');
  const args = ['fixture', '--from', fixtures, '--manifest', manifest, '--out', out];
  await assert.rejects(main(args), /has no export manifest/);
  const original = readFileSync(join(fixtures, 'export-manifest.json'), 'utf8');
  writeFileSync(manifest, original);
  await assert.rejects(main(args), /manifest is unstamped/);
  stampFixture(manifest, original);
  writeFileSync(manifest, original.replace('"proposed"', '"no_action"'));
  await assert.rejects(main(args), /changed after it was stamped/);
  assert.equal(existsSync(out), false);
  const wrongHead = original.replace(fixtureManifest().runs[0].original.head, '0'.repeat(64));
  writeFileSync(manifest, wrongHead);
  stampFixture(manifest, wrongHead);
  await assert.rejects(main(args), /is not in the manifest with head/);
  assert.equal(existsSync(out), false);
  writeFileSync(manifest, original);
  stampFixture(manifest, original);
  await assert.rejects(main(['other', ...args.slice(1)]), /batch.json belongs to a different batch/);
  await main(args);
  assert.equal(readFileSync(out, 'utf8'), renderResults(await resultsOf(fixtures, fixtureManifest())));
  await main([...args, '--check']);
  writeFileSync(out, readFileSync(out, 'utf8').replace('"pass": true', '"pass": false'));
  await assert.rejects(main([...args, '--check']), /differs from grading the logs again/);
});

test('a stub-model batch, exported, gives the agent line: its pass^3 and a cost that is the logs\' settled sends', async t => {
  const root = tempDir(t), at = { dir: join(root, 'runlogs'), lockPath: join(root, 'lock.sqlite'), ledger: join(root, 'ledger.sqlite') };
  const cases = devCases(2);
  await stubBatch({ batch: 'stub1', cases, repeats: 3, ...at });
  const folder = join(at.dir, 'stub1'), { manifest } = exportBatch(folder, { username: 'zz-test-user' });
  const manifestPath = join(root, 'runlogs-stub1.json'), out = join(root, 'results-stub1.json');
  writeFileSync(manifestPath, manifest);
  stampFixture(manifestPath, manifest);
  await main(['stub1', '--from', folder, '--manifest', manifestPath, '--out', out]);
  const results = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(results.method, 'agent');
  assert.equal(results.runs.length, 6);
  // The cost, counted again from every send_attempt line the logs hold, is what the results file carries.
  const settled = logsIn(folder).flatMap(c => c.events).filter(e => e.type === 'send_attempt').reduce((s, e) => s + (e.settled_micros ?? 0), 0);
  assert.ok(settled > 0, 'the stub sends settle a cost on the real price card');
  assert.equal(results.runs.reduce((s, r) => s + r.spent_micros, 0), settled);

  const passed = cases.filter(c => results.runs.filter(r => r.case_id === c.id).every(r => r.pass)).length;
  const block = renderResultBlock({ ...committedInputs(), results: [results] });
  const usd = micros => `$${(micros / 1e6).toFixed(4)}`;
  assert.ok(block.includes(`- Agent, batch \`stub1\` (${results.model}, 6 runs): pass^3 ${passed}/2 (95% CI `), block);
  assert.ok(block.includes(`measured ${usd(settled / 6)} per log`));
  // A void log restarted: its spend counts, the log does not count as a run.
  const pending = { ...results.runs[0], run_id: 'pending', case_id: 'dev-pending', head: null,
    status: 'no_counting_log', scored: false, pass: null, spent_micros: 0 };
  const withVoid = { ...results, runs: [...results.runs, pending], superseded: [{ run_id: 'void-1', case_id: cases[0].id, head: '0'.repeat(64), status: 'provider_unavailable', spent_micros: 6000 }] };
  const voided = renderResultBlock({ ...committedInputs(), results: [withVoid] });
  assert.ok(voided.includes(', 6 runs)') && voided.includes('1 void or crashed log(s)'));
  assert.ok(voided.includes(`measured ${usd((settled + 6000) / 7)} per log`));
  // A correction covering the counted runs but not the void log's sends does not reconcile the cost that includes it.
  const sends = ids => ids.map(run => ({ run, attempt: 1, settledMicros: 1 }));
  const counted = results.runs.map(r => r.run_id);
  const reconciledWith = ids => renderResultBlock({ ...committedInputs(), results: [withVoid], corrections: [{ at: '2026-12-20T00:00:00Z', sends: sends(ids) }] });
  assert.match(reconciledWith(counted), /not yet reconciled/);
  assert.match(reconciledWith([...counted, 'void-1']), /reconciled with the provider's usage page on 2026-12-20/);
});
