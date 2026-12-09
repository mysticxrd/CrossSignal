// Ticket 20c: a batch's executions read their stop and the operator's switch from files in the batch's controls
// folder, at most the preregistered number of runs are in flight, a run that throws lets the runs in flight finish
// before the batch stops, and `npm run e1:batch` runs a code-policy batch once. Stub provider and code policies only:
// nothing leaves the process.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CONCURRENCY_LIMIT, batchRunId, harnessVersion } from '../e1/batch.mjs';
import { restartId } from '../e1/run.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { batchCommand } from '../scripts/e1-batch.mjs';
import { STUB_SYSTEM, devCases, stubBatch } from './helpers/e1-batch-case.mjs';

const ACTING = devCases(1, { acting: true });
const TWO = devCases(2);

function place(t) {
  const root = mkdtempSync(join(tmpdir(), 'e1-batch-command-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, dir: join(root, 'runlogs'), lockPath: join(root, 'batch.lock.sqlite'), ledger: join(root, 'ledger.sqlite') };
}
const controlsOf = at => join(at.dir, 'b1', 'controls');
const runIdOf = (c, repeat = 1) => batchRunId({ batch: 'b1', caseId: c.id, repeat, harness: harnessVersion({ system: STUB_SYSTEM }) });
const eventsOf = (at, id) => verifyChain(readFileSync(join(at.dir, 'b1', `${id}.jsonl`), 'utf8')).events;
const of = (events, type) => events.filter(e => e.type === type);

// One acting run, with `act(controls folder)` done once its execution's first write has landed.
async function actAfterFirstWrite(t, act, { claimFirst = false } = {}) {
  const at = place(t), [c] = ACTING, first = runIdOf(c);
  if (claimFirst) {
    const budget = new OrderBudget(at.ledger, 25_000_000);
    try { budget.claim(first, 'nebius'); } finally { budget.close(); }
  }
  let writes = 0;
  const runs = await stubBatch({ cases: ACTING, repeats: 1, ...at, onJournaled: () => { if (++writes === 1) act(controlsOf(at), first); } });
  const id = claimFirst ? restartId(first) : first;
  return { at, runs, events: eventsOf(at, id), id };
}

test('with no control files, every operation of an approved run lands and nothing stops', { timeout: 120_000 }, async t => {
  const { at, runs, events } = await actAfterFirstWrite(t, () => {});
  assert.ok(existsSync(controlsOf(at)), 'the runner made the controls folder');
  assert.equal(runs[0].ran, true);
  assert.equal(of(events, 'stop').length, 0);
  assert.ok(of(events, 'op_intent').length > 1, 'the case has more than one operation, so a stop after the first halts the rest');
  assert.equal(of(events, 'op_outcome').length, of(events, 'op_intent').length);
});

const HALTS = {
  'a stop-<run id> file': { by: 'stop', act: (dir, id) => writeFileSync(join(dir, `stop-${id}`), '') },
  'the switch file': { by: 'switch', act: dir => writeFileSync(join(dir, 'switch'), '') },
  'a deleted controls folder': { by: 'unreadable', act: dir => rmSync(dir, { recursive: true }) },
};
for (const [name, { by, act }] of Object.entries(HALTS)) {
  test(`${name} halts the run's execution with a stop line`, { timeout: 120_000 }, async t => {
    const { events } = await actAfterFirstWrite(t, act);
    const stops = of(events, 'stop'), landed = of(events, 'op_outcome').length;
    assert.equal(stops.length, 1);
    assert.equal(stops[0].by, by);
    assert.equal(stops[0].applied, landed, 'what landed before the stop stays');
    assert.equal(of(events, 'op_intent').length, landed, 'no operation is sent after the stop');
  });
}

test('a restart honours a stop under the id of the run it restarts', { timeout: 120_000 }, async t => {
  const { events, id } = await actAfterFirstWrite(t, (dir, first) => writeFileSync(join(dir, `stop-${first}`), ''), { claimFirst: true });
  assert.equal(events[0].run_id, id);
  assert.notEqual(events[0].restart_of, null);
  assert.equal(of(events, 'stop')[0]?.by, 'stop');
});

test(`no more than ${CONCURRENCY_LIMIT} runs are ever in flight`, { timeout: 120_000 }, async t => {
  const at = place(t), repeats = 3, total = TWO.length * repeats;
  assert.ok(total > CONCURRENCY_LIMIT, 'the batch holds more runs than the limit');
  const waiting = [];
  let inFlight = 0, most = 0;
  const fetchWrap = f => async (...args) => {
    inFlight += 1; most = Math.max(most, inFlight);
    await new Promise(go => waiting.push(go));
    inFlight -= 1;
    return f(...args);
  };
  const batch = stubBatch({ cases: TWO, repeats, ...at, fetchWrap });
  const settled = async () => { for (let i = 0; i < 200 && waiting.length < CONCURRENCY_LIMIT; i++) await new Promise(r => setTimeout(r, 25)); };
  await settled();
  await new Promise(r => setTimeout(r, 300));
  assert.equal(waiting.length, CONCURRENCY_LIMIT, 'the limit is reached, and no run past it starts while all are held');
  // Let them go one at a time, so each freed place is taken before the next is freed.
  let finished = false;
  batch.finally(() => { finished = true; });
  while (!finished) {
    waiting.shift()?.();
    await new Promise(r => setTimeout(r, 25));
  }
  const runs = await batch;
  assert.equal(runs.filter(r => r.ran).length, total);
  assert.equal(most, CONCURRENCY_LIMIT);
});

test('a run that throws stops the batch only after the runs in flight have closed', { timeout: 120_000 }, async t => {
  const at = place(t), repeats = 3, ids = TWO.flatMap(c => Array.from({ length: repeats }, (_, i) => runIdOf(c, i + 1)));
  const held = [], boom = new Error('test: this run throws');
  const fetchWrap = (f, run) => {
    if (run.runId === ids[0]) {
      // Free the others once every run in flight is held at its send, however long they take to get there.
      (async () => {
        for (let i = 0; i < 2000 && held.length < CONCURRENCY_LIMIT - 1; i++) await new Promise(r => setTimeout(r, 10));
        held.splice(0).forEach(go => go());
      })();
      throw boom;
    }
    return async (...args) => { await new Promise(go => held.push(go)); return f(...args); };
  };
  await assert.rejects(stubBatch({ cases: TWO, repeats, ...at, fetchWrap }), boom);
  const logged = readdirSync(join(at.dir, 'b1')).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl')).map(f => f.slice(0, -6));
  const inFlight = ids.slice(1, CONCURRENCY_LIMIT);
  assert.deepEqual(logged.sort(), ids.slice(0, CONCURRENCY_LIMIT).sort(), 'no run starts after the throw');
  for (const id of inFlight) assert.equal(eventsOf(at, id).at(-1).type, 'closed', `${id} finished before the batch stopped`);
});

test('a start that finds the switch on refuses and runs nothing', async t => {
  const at = place(t);
  mkdirSync(controlsOf(at), { recursive: true });
  writeFileSync(join(controlsOf(at), 'switch'), '');
  await assert.rejects(stubBatch({ cases: ACTING, repeats: 1, ...at }), /batch_switch_on/);
  assert.deepEqual(readdirSync(join(at.dir, 'b1')).filter(f => f.endsWith('.jsonl')), []);
});

test('npm run e1:batch runs a code-policy batch once, and a second start skips it', { timeout: 120_000 }, async t => {
  const at = place(t), args = ['--batch', 'c1', '--method', 'no_cause', '--cases', 'dev-01', '--repeats', '1'], log = () => {};
  const first = await batchCommand(args, { dir: at.dir, lockPath: at.lockPath, log });
  assert.deepEqual(first.map(r => r.ran), [true]);
  assert.ok(existsSync(join(at.dir, 'c1', 'controls')));
  const again = await batchCommand(args, { dir: at.dir, lockPath: at.lockPath, log });
  assert.deepEqual(again.map(r => [r.ran, r.status]), [[false, first[0].status]]);
});

test('e1:batch --live without --max-usd refuses, and writes nothing', async t => {
  const at = place(t);
  await assert.rejects(batchCommand(['--batch', 'c1', '--live'], { dir: at.dir, lockPath: at.lockPath, ledgerPath: at.ledger, log: () => {} }), /needs --max-usd/);
  assert.equal(existsSync(at.ledger), false);
  assert.equal(existsSync(at.dir), false);
  assert.equal(existsSync(at.lockPath), false);
});

test('e1:batch refuses a batch name that is not a plain name, before it writes anything', async t => {
  const at = place(t);
  await assert.rejects(batchCommand(['--batch', '../outside'], { dir: at.dir, lockPath: at.lockPath, log: () => {} }), /give --batch/);
  assert.equal(existsSync(at.dir), false);
  assert.equal(existsSync(join(at.root, 'outside')), false);
});
