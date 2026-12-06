// Ticket 20a: one batch runner at a time, fixed run ids, closed runs skipped. Every batch runs the oracle on the code
// provider (tests/helpers/e1-batch-case.mjs): real loop, approval, executor and verifier, nothing sent or spent.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { batchRunId, harnessVersion, planBatch, takeBatchLock } from '../e1/batch.mjs';
import { codeCard } from '../e1/code-provider.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { createRunLog, verifyChain } from '../e1/run-log.mjs';
import { SYSTEM, devCases, oracleBatch } from './helpers/e1-batch-case.mjs';

const CASES = devCases(2);
const REPEATS = 2;

function place(t) {
  const root = mkdtempSync(join(tmpdir(), 'e1-batch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { dir: join(root, 'runlogs'), lockPath: join(root, 'batch.lock.sqlite'), ledger: join(root, 'ledger.sqlite'), root };
}
const claims = ledger => {
  if (!existsSync(ledger)) return [];
  const db = new DatabaseSync(ledger);
  try { return db.prepare('SELECT id FROM runs ORDER BY id').all().map(r => r.id); } finally { db.close(); }
};
const planned = (system = SYSTEM) => planBatch({ batch: 'b1', cases: CASES, repeats: REPEATS, harness: harnessVersion({ system }) });
const lastEvent = (dir, runId) => verifyChain(readFileSync(join(dir, 'b1', `${runId}.jsonl`), 'utf8')).events.at(-1);
const logBytes = dir => Object.fromEntries(readdirSync(join(dir, 'b1')).filter(f => f.endsWith('.jsonl')).map(f => [f, readFileSync(join(dir, 'b1', f), 'utf8')]));

// A batch runner in a child process, `hold` to wait after taking the lock until `go()`.
function child(t, { dir, lockPath, ledger }, mode = '') {
  const proc = spawn(process.execPath, ['--no-warnings', 'tests/helpers/e1-batch-child.mjs', dir, lockPath, ledger, String(CASES.length), mode],
    { windowsHide: true });
  // A child left waiting (a test that failed before go()) must not outlive its test.
  t.after(() => { if (proc.exitCode === null) proc.kill('SIGKILL'); });
  let out = '', err = '';
  proc.stdout.on('data', chunk => { out += chunk; });
  proc.stderr.on('data', chunk => { err += chunk; });
  const exited = new Promise(resolve => proc.on('exit', code => resolve(code)));
  const said = async word => { while (!out.includes(word)) { if (proc.exitCode !== null) throw new Error(`child ended: ${out} ${err}`); await new Promise(r => setTimeout(r, 20)); } };
  return { said, go: () => proc.stdin.write('go\n'), done: async () => { assert.equal(await exited, 0, err); return out.trim().split('\n').at(-1); } };
}

test('starting the same batch twice at once: one runs, the other refuses', { timeout: 120_000 }, async t => {
  const at = place(t), plan = planned();
  const first = child(t, at, 'hold');
  await first.said('locked');
  const second = child(t, at);
  assert.equal(await second.done(), 'refused batch_locked');
  first.go();
  const ran = JSON.parse(await first.done());
  assert.deepEqual(ran.map(r => r.run_id), plan.map(r => r.run_id));
  assert.ok(ran.every(r => r.ran));
  for (const r of ran) assert.deepEqual([lastEvent(at.dir, r.run_id).type, lastEvent(at.dir, r.run_id).status], ['closed', r.status]);
  assert.deepEqual(claims(at.ledger), plan.map(r => r.run_id).sort(), 'each run claimed once, by the runner that held the lock');
});

test('a lock that cannot be taken runs nothing', async t => {
  const at = place(t);
  mkdirSync(join(at.root, 'a-folder'));
  for (const lockPath of [join(at.root, 'missing', 'batch.lock.sqlite'), join(at.root, 'a-folder')]) {
    await assert.rejects(oracleBatch({ cases: CASES, repeats: REPEATS, ...at, lockPath }), { code: 'batch_lock_unavailable' });
  }
  assert.equal(existsSync(at.dir), false, 'no batch folder was made');
  assert.deepEqual(claims(at.ledger), []);
});

test('the lock is freed when the batch ends, even by a throw', async t => {
  const at = place(t);
  takeBatchLock(at.lockPath)();
  await assert.rejects(oracleBatch({ cases: CASES, repeats: 0, ...at }), /repeats must be a positive integer/);
  takeBatchLock(at.lockPath)();
});

test('a second start after the first finishes skips every closed run and claims nothing', { timeout: 120_000 }, async t => {
  const at = place(t), plan = planned();
  const first = await oracleBatch({ cases: CASES, repeats: REPEATS, ...at });
  const bytes = logBytes(at.dir), claimed = claims(at.ledger);
  assert.equal(first.filter(r => r.ran).length, plan.length);
  const again = await oracleBatch({ cases: CASES, repeats: REPEATS, ...at });
  assert.deepEqual(again, first.map(r => ({ ...r, ran: false })));
  assert.deepEqual(logBytes(at.dir), bytes, 'no log was written again');
  assert.deepEqual(claims(at.ledger), claimed);
});

test('a batch is pinned: a start under another harness, card or repeat count refuses', { timeout: 120_000 }, async t => {
  const at = place(t);
  await oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at });
  const claimed = claims(at.ledger);
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at, system: `${SYSTEM} Changed.` }), { code: 'batch_pin_changed' });
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 2, ...at }), { code: 'batch_pin_changed' });
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at, card: codeCard('checklist') }), { code: 'batch_pin_changed' });
  assert.deepEqual(claims(at.ledger), claimed);
});

test('an unclosed run refuses the whole batch before any run starts', async t => {
  const at = place(t), plan = planned();
  mkdirSync(join(at.dir, 'b1'), { recursive: true });
  const log = createRunLog(join(at.dir, 'b1', `${plan.at(-1).run_id}.jsonl`), { run_id: plan.at(-1).run_id });
  closeSync(log.fd); // a writer that died with its log open
  await assert.rejects(oracleBatch({ cases: CASES, repeats: REPEATS, ...at }), err => err.code === 'batch_unfinished' && err.message.includes(plan.at(-1).run_id));
  assert.deepEqual(claims(at.ledger), []);
  assert.deepEqual(Object.keys(logBytes(at.dir)), [`${plan.at(-1).run_id}.jsonl`]);
});

test('a run id is fixed by its batch, case, repeat and harness', () => {
  const harness = harnessVersion({ system: SYSTEM }), base = { batch: 'b1', caseId: 'dev-01', repeat: 1, harness };
  assert.equal(batchRunId(base), batchRunId({ ...base }));
  const others = [{ batch: 'b2' }, { caseId: 'dev-02' }, { repeat: 2 }, { harness: harnessVersion({ system: `${SYSTEM}!` }) },
    { harness: harnessVersion({ system: SYSTEM, caps: { ...LOOP_CAPS, calls: LOOP_CAPS.calls + 1 } }) }];
  const ids = new Set([base, ...others.map(o => ({ ...base, ...o }))].map(batchRunId));
  assert.equal(ids.size, others.length + 1);
  for (const id of ids) assert.match(id, /^dev-0[12]-r[12]-[0-9a-f]{12}$/);
});
