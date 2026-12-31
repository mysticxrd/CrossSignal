// Tickets 20a and 20b: one batch runner at a time, fixed run ids, closed runs skipped, unfinished runs settled. Every
// batch runs the oracle on the code provider (tests/helpers/e1-batch-case.mjs): real loop, approval, executor and
// verifier, nothing sent or spent. The kill-and-rerun tests are in e1-batch-rerun.test.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { batchPin, batchRunId, harnessVersion, planBatch, samePin, takeBatchLock } from '../e1/batch.mjs';
import { codeCard } from '../e1/code-provider.mjs';
import { LOOP_CAPS, LOOP_HASH, LOOP_NOTES, LOOP_SETTINGS, OUTPUT_LIMITS } from '../e1/loop.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { restartId } from '../e1/run.mjs';
import { VOID_STATUSES, ZERO, closeNotRun, createRunLog, sha256, verifyChain } from '../e1/run-log.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { TOOLSET_HASH } from '../e1/tools/index.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { SYSTEM, card, devCases, oracleBatch } from './helpers/e1-batch-case.mjs';

const CHILD = fileURLToPath(new URL('./helpers/e1-batch-child.mjs', import.meta.url));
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
  const proc = spawn(process.execPath, ['--no-warnings', CHILD, dir, lockPath, ledger, String(CASES.length), mode],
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
  const folder = join(at.dir, 'b1');
  const pin = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8'));
  const header = verifyChain(readFileSync(join(folder, ran[0].run_id + '.jsonl'), 'utf8')).events[0];
  assert.equal(header.batch_sha256, sha256(canonicalJson(pin)));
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

test('onFinished sees every run closed and still holds the lock, so no other start writes during a closing check', async t => {
  const at = place(t);
  let seen = null;
  const runs = await oracleBatch({ cases: CASES, repeats: 1, ...at, onFinished: async done => {
    seen = done;
    assert.throws(() => takeBatchLock(at.lockPath), { code: 'batch_locked' });
    for (const r of done) assert.equal(lastEvent(at.dir, r.run_id).type, 'closed');
  } });
  assert.deepEqual(seen, runs);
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

test('a batch is pinned: a start under another harness, card, case list or repeat count refuses', { timeout: 120_000 }, async t => {
  const at = place(t);
  await oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at });
  const claimed = claims(at.ledger);
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at, system: `${SYSTEM} Changed.` }), { code: 'batch_pin_changed' });
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 2, ...at }), { code: 'batch_pin_changed' });
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at, card: codeCard('checklist') }), { code: 'batch_pin_changed' });
  await assert.rejects(oracleBatch({ cases: CASES, repeats: 1, ...at }), { code: 'batch_pin_changed' });
  assert.deepEqual(claims(at.ledger), claimed);
});

test('a pin from before efforts were named is a low one: it matches a low start and refuses a high one', () => {
  const start = { batch: 'b1', harness: 'h', system: SYSTEM, worldVersion: 'w', card, cases: CASES.slice(0, 1), repeats: 1 };
  const { effort, ...older } = batchPin(start);
  assert.equal(effort, 'low');
  assert.equal(samePin(older, batchPin(start)), true);
  assert.equal(samePin(older, batchPin({ ...start, effort: 'high' })), false);
  assert.equal(samePin(batchPin({ ...start, effort: 'high' }), batchPin(start)), false);
  // The effort is no part of the harness version, so these stay what the experiment log records.
  assert.deepEqual([PROMPTS.v3, PROMPTS.v4].map(system => harnessVersion({ system }).slice(0, 12)), ['6c948dc45ba6', 'd695a6ae0d15']);
});

test('a pin from before output limits were named ran at 8,192: it refuses the wide limit, which is its own harness version', () => {
  const start = { batch: 'b1', harness: 'h', system: SYSTEM, worldVersion: 'w', card, cases: CASES.slice(0, 1), repeats: 1 };
  const { output_limit: limit, ...older } = batchPin(start), wide = OUTPUT_LIMITS[32768];
  assert.equal(limit, 8192);
  assert.equal(samePin(older, batchPin(start)), true);
  assert.equal(samePin(older, batchPin({ ...start, caps: wide })), false);
  assert.equal(samePin(batchPin({ ...start, caps: wide }), batchPin(start)), false);
  const changed = Object.keys(wide).filter(k => wide[k] !== LOOP_CAPS[k]);
  assert.deepEqual(changed, ['output_tokens', 'send_ms'], 'every other cap is the same');
  assert.ok(wide.send_ms < 300_000, 'a send ends before Node\'s fetch gives up on it');
  assert.deepEqual(['v3', 'v4'].map(v => harnessVersion({ system: PROMPTS[v], caps: wide }).slice(0, 12)), ['892fda65be34', '5b7d83ba1b6d']);
});

// Ticket 20b: leaves one case's only run as a killed or ended writer would, then checks how a start settles it.
const logAt = (at, id) => { mkdirSync(join(at.dir, 'b1'), { recursive: true }); return join(at.dir, 'b1', `${id}.jsonl`); };
const closedAs = (at, id, status) => closeNotRun(createRunLog(logAt(at, id), { run_id: id }), status);
const VOID = [...VOID_STATUSES][0];
// A writer that died: its lock names, on this host, a pid no process can hold (odd, so never a Windows pid, which is
// a multiple of 4; above 2^22, Linux's highest pid_max), as a killed run's lock names one that has gone.
const DEAD = 2 ** 22 + 1;
assert.throws(() => process.kill(DEAD, 0), { code: 'ESRCH' });
const killed = log => { closeSync(log.fd); writeFileSync(`${log.path}.lock`, `${JSON.stringify({ pid: DEAD, host: hostname() })}\n`); };
const claim = (at, id) => { const b = new OrderBudget(at.ledger, 0); try { b.claim(id, card.provider); } finally { b.close(); } };
const ONE = () => planBatch({ batch: 'b1', cases: CASES.slice(0, 1), repeats: 1, harness: harnessVersion({ system: SYSTEM }) })[0].run_id;
const events = (at, id) => verifyChain(readFileSync(logAt(at, id), 'utf8')).events;
const headOf = (at, id) => verifyChain(readFileSync(logAt(at, id), 'utf8')).head;
// `head`: the restart_of head the restart must carry (a function of the settled first log), or none when the case is
// done without one; `status`: what the start reports; `check`: anything else the settling must leave.
const SETTLES = {
  'an unclosed log is closed crashed and restarted': {
    leave: (at, id) => killed(createRunLog(logAt(at, id), { run_id: id })), head: headOf,
    check: (at, id) => assert.deepEqual([events(at, id).at(-1).type, events(at, id).at(-1).status], ['closed', 'crashed']) },
  'a log killed between its stamp and closed keeps the stamp\'s status and is done': {
    leave: (at, id) => {
      const log = createRunLog(logAt(at, id), { run_id: id });
      log.append('stamp', { status: 'no_action', landed: 'not_run(no_action)', fixed: 'not_run(no_action)', realised: 'not_run(no_action)' });
      killed(log);
    }, status: 'no_action' },
  'an empty log (killed before its header) is restarted from zeros': { leave: (at, id) => writeFileSync(logAt(at, id), ''), head: () => ZERO },
  'a run id the ledger holds with no log is restarted from zeros': { leave: claim, head: () => ZERO },
  'a first attempt closed crashed is restarted': { leave: (at, id) => closedAs(at, id, 'crashed'), head: headOf },
  'a first attempt closed void is restarted': { leave: (at, id) => closedAs(at, id, VOID), head: headOf },
  'a restart left unclosed is closed crashed, and its case is not scored': {
    leave: (at, id) => { closedAs(at, id, VOID); killed(createRunLog(logAt(at, restartId(id)), { run_id: restartId(id) })); }, status: 'not_scored',
    check: (at, id) => assert.equal(events(at, restartId(id)).at(-1).status, 'crashed') },
  'a restart claimed with no log leaves its case not scored': { leave: (at, id) => { closedAs(at, id, VOID); claim(at, restartId(id)); }, status: 'not_scored' },
};
for (const [name, { leave, head, status, check = () => {} }] of Object.entries(SETTLES)) {
  test(name, async t => {
    const at = place(t), id = ONE();
    leave(at, id);
    const [out] = await oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at });
    check(at, id);
    if (!head) {
      assert.deepEqual([out.ran, out.status], [false, status]);
      assert.equal(existsSync(logAt(at, `${restartId(id)}-a2`)), false, 'never a third attempt');
      return;
    }
    const restart = events(at, restartId(id));
    assert.deepEqual([out.ran, out.status], [true, restart.at(-1).status]);
    assert.deepEqual(restart[0].restart_of, { run_id: id, head: head(at, id) });
    assert.equal(restart[0].attempt, 2);
    assert.equal(existsSync(logAt(at, id)) && events(at, id).some(e => e.type === 'resume'), false, 'never resumed');
  });
}

const BROKEN = {
  'a chain that breaks before its last line': text => {
    const lines = text.split('\n');
    lines[1] = lines[1].replace('"type"', '"typo"');
    return lines.join('\n');
  },
  'bytes after a closed line': text => `${text}{"partial`,
};
for (const [name, damage] of Object.entries(BROKEN)) {
  test(`a log with ${name} refuses the batch, and nothing is touched`, async t => {
    const at = place(t), id = ONE();
    closedAs(at, id, VOID);
    writeFileSync(logAt(at, id), damage(readFileSync(logAt(at, id), 'utf8')));
    const files = logBytes(at.dir);
    await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at }), err => err.code === 'batch_broken_log' && err.message.includes(id));
    assert.deepEqual(logBytes(at.dir), files);
    assert.deepEqual(claims(at.ledger), []);
  });
}

test('a run whose two attempts were both left open refuses after closing, never starting attempt 1 again', async t => {
  const at = place(t), id = ONE();
  killed(createRunLog(logAt(at, id), { run_id: id }));
  killed(createRunLog(logAt(at, restartId(id)), { run_id: restartId(id) }));
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at }), err => err.code === 'batch_unsettled' && err.message.includes(id));
  assert.deepEqual(claims(at.ledger), []);
});

test('an unclosed log whose writer is alive is never taken from it', async t => {
  const at = place(t), id = ONE(), log = createRunLog(logAt(at, id), { run_id: id });
  t.after(() => closeSync(log.fd));
  const files = logBytes(at.dir);
  await assert.rejects(oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at }), /run_locked/);
  assert.deepEqual(logBytes(at.dir), files);
  assert.deepEqual(claims(at.ledger), []);
});

test('a restart that also ended void or crashed is done, and reads not_scored as a first start reports it', async t => {
  for (const status of [VOID, 'crashed']) {
    const at = place(t), [run] = planBatch({ batch: 'b1', cases: CASES.slice(0, 1), repeats: 1, harness: harnessVersion({ system: SYSTEM }) });
    closedAs(at, run.run_id, VOID);
    closedAs(at, restartId(run.run_id), status);
    assert.deepEqual(await oracleBatch({ cases: CASES.slice(0, 1), repeats: 1, ...at }),
      [{ run_id: run.run_id, case_id: CASES[0].id, repeat: 1, ran: false, status: 'not_scored' }]);
    assert.deepEqual(claims(at.ledger), []);
  }
});

test('a run id is fixed by its batch, case, repeat and harness', () => {
  const harness = harnessVersion({ system: SYSTEM }), base = { batch: 'b1', caseId: 'dev-01', repeat: 1, harness };
  assert.equal(batchRunId(base), batchRunId({ ...base }));
  const others = [{ batch: 'b2' }, { caseId: 'dev-02' }, { repeat: 2 }, { harness: harnessVersion({ system: `${SYSTEM}!` }) },
    { harness: harnessVersion({ system: SYSTEM, caps: { ...LOOP_CAPS, calls: LOOP_CAPS.calls + 1 } }) },
    ...Object.keys(LOOP_NOTES).map(note => ({ harness: harnessVersion({ system: SYSTEM,
      settings: { ...LOOP_SETTINGS, notes: { ...LOOP_NOTES, [note]: `${LOOP_NOTES[note]} Changed.` } } }) })),
    { harness: harnessVersion({ system: SYSTEM, settings: { ...LOOP_SETTINGS, alone: ['propose'] } }) }];
  const ids = new Set([base, ...others.map(o => ({ ...base, ...o }))].map(batchRunId));
  assert.equal(ids.size, others.length + 1);
  for (const id of ids) assert.match(id, /^dev-0[12]-r[12]-[0-9a-f]{12}$/);
  // With the default caps the loop part is the loop's own hash, so the harness moves whenever LOOP_HASH does.
  assert.equal(harness, sha256(canonicalJson({ prompt: sha256(SYSTEM), toolset: TOOLSET_HASH, loop: LOOP_HASH })));
  const swapped = { ...CASES[0], key: CASES[1].key };
  assert.throws(() => planBatch({ batch: 'b1', cases: [swapped], repeats: 1, harness }), /carries the key of/);
});
