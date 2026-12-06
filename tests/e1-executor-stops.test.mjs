import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decide, fixedRule, pricedProposal } from '../e1/approval.mjs';
import { NO_CONTROLS, fileControls, readControls } from '../e1/controls.mjs';
import { execute, resume } from '../e1/executor.mjs';
import { cardinality, createRunLog } from '../e1/run-log.mjs';
import { restartId } from '../e1/run.mjs';
import { approvedRun, captureCase, fresh, landedWrites, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';

// Ticket 18d (section 5 decision 9): a stop and the global switch are read before every operation, and unreadable
// means stop. Every figure comes from a committed development case's key and the run log, never from a literal.
const ops = events => events.filter(e => e.type === 'op_intent' || e.type === 'op_outcome');
const closeProposed = log => {
  log.append('stamp', { status: 'proposed', landed: 'not_run(proposed)', fixed: 'not_run(proposed)', realised: 'not_run(proposed)' });
  log.close('proposed');
};
// Controls whose answer is `then` from read number `from` on (1-based), and nothing on before it.
const from = (n, then) => {
  let reads = 0;
  return { read: async () => (++reads >= n ? then() : { stop: false, switch: false }) };
};

test('a stop between operations writes stop, sends nothing more, and a resume under the old approval refuses', async t => {
  const dir = fresh(t);
  const c = captureCase();
  const { sim, log, events } = await approvedRun(dir, { c, proposal: c.money });
  onEnd(t, () => sim.close());
  const result = await execute({ controls: from(2, () => ({ stop: true, switch: false })), log, events: events(), proposal: c.money, backend: sim.backend });
  assert.deepEqual([result.status, result.refusal, result.halt, result.applied.length], ['partially_applied', 'stopped', 'stop', 1]);
  const first = events().find(e => e.type === 'op_intent');
  const stop = events().at(-1);
  assert.deepEqual([stop.type, stop.by, stop.applied], ['stop', 'stop', 1]);
  assert.equal(stop.before, result.stopped_at);
  assert.notEqual(stop.before, first.key, 'the stop came after the first operation, before the second');
  assert.deepEqual(ops(events()).map(e => e.type), ['op_intent', 'op_outcome'], 'nothing is announced after the stop');
  assert.equal(landedWrites(dir).length, 1, 'what landed stays, and nothing more is sent');

  const again = await resume({ controls: NO_CONTROLS, log, events: events(), proposal: c.money, backend: sim.backend });
  assert.deepEqual(again, { status: 'refused', refusal: 'stopped', applied: [] });
  assert.equal(landedWrites(dir).length, 1, 'going on needs a fresh approval');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

for (const [name, answer, halt] of [
  ['the switch on', () => ({ stop: false, switch: true }), 'switch'],
  ['a read that throws', () => { throw new Error('disk gone'); }, 'unreadable'],
  ['an answer that is not two booleans', () => ({ stop: 'no', switch: false }), 'unreadable'],
]) {
  test(`${name} before the first operation: stop is written, nothing is sent, and the approval is spent`, async t => {
    const dir = fresh(t);
    const { sim, log, proposal, events } = await approvedRun(dir);
    onEnd(t, () => { sim.close(); log.close('crashed'); });
    const result = await execute({ controls: { read: async () => answer() }, log, events: events(), proposal, backend: sim.backend });
    assert.deepEqual([result.status, result.halt, result.applied], ['stopped', halt, []]);
    assert.deepEqual([events().at(-1).type, events().at(-1).by], ['stop', halt]);
    assert.deepEqual(ops(events()), []);
    assert.equal(landedWrites(dir).length, 0);
    // Nothing ran under the approval, yet the stop spends it: a second execute with the halt gone still refuses.
    const again = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
    assert.deepEqual(again, { status: 'refused', refusal: 'stopped', applied: [] });
    assert.equal(landedWrites(dir).length, 0);
  });
}

test('a stop read on resume, after a landed capture and a lost mark-paid, still reports the capture applied', async t => {
  const dir = fresh(t);
  const c = captureCase();
  const { sim, log, events } = await approvedRun(dir, { c, proposal: c.money });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const timeout = { ...sim.backend, wcUpdateOrder: async () => { throw new Error('timed out'); } };
  const first = await execute({ controls: NO_CONTROLS, log, events: events(), proposal: c.money, backend: timeout });
  assert.deepEqual([first.status, first.applied.length], ['interrupted', 1]);
  const result = await resume({ controls: from(1, () => ({ stop: true, switch: false })), log, events: events(), proposal: c.money, backend: sim.backend });
  assert.deepEqual([result.status, result.applied], ['partially_applied', first.applied]);
  const stop = events().find(e => e.type === 'stop');
  assert.deepEqual([stop.by, stop.applied], ['stop', first.applied.length]);
  assert.equal(landedWrites(dir).length, first.applied.length);
});

test('a caller that passes no controls throws before anything is written, and so does a bad run id', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const before = events().length;
  await assert.rejects(execute({ log, events: events(), proposal, backend: sim.backend }), /need controls/);
  await assert.rejects(resume({ log, events: events(), proposal, backend: sim.backend }), /need controls/);
  assert.equal(events().length, before);
  for (const runId of [undefined, '', '../r_1']) assert.throws(() => fileControls(dir, { run_id: runId }), /bad run id/);
  assert.throws(() => fileControls(dir, { run_id: 'r_1-a2', restart_of: { run_id: '../r_1' } }), /bad run id/);
});

test('a crash resumes under the same approval, and a stop read then closes the open intent unsent', async t => {
  const dir = fresh(t);
  const { sim, log, proposal, events } = await approvedRun(dir);
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const timeout = { ...sim.backend, capturePayment: async () => { throw new Error('timed out'); } };
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: timeout })).status, 'interrupted');
  const intent = events().find(e => e.type === 'op_intent');
  const result = await resume({ controls: from(1, () => ({ stop: true, switch: false })), log, events: events(), proposal, backend: sim.backend });
  assert.deepEqual([result.status, result.halt], ['stopped', 'stop']);
  const closed = events().find(e => e.type === 'op_outcome' && e.intent === intent.seq);
  assert.deepEqual([closed.outcome, closed.error], ['refused', { code: 'not_sent', reason: 'stopped' }]);
  assert.equal(events().at(closed.seq - 1).type, 'stop', 'the stop is written before the intent it leaves unsent is closed');
  assert.equal(landedWrites(dir).length, 0);
});

for (const [name, controls, reason] of [
  ['the switch blocks a new approval', { read: async () => ({ stop: false, switch: true }) }, 'switch_on'],
  ['a switch that cannot be read blocks a new approval', { read: async () => { throw new Error('denied'); } }, 'switch_unreadable'],
  // Ticket 18f: a yes given under the merchant's stop would be spent by the executor's halt before its first operation.
  ['the merchant\'s stop blocks a new approval', { read: async () => ({ stop: true, switch: false }) }, 'stop_on'],
  // Ticket 18f: the reason names the control that failed, not the switch that read fine.
  ['a stop that cannot be read blocks a new approval', { read: async () => ({ stop: null, switch: false }) }, 'stop_unreadable'],
  ['the switch is named over a stop that cannot be read', { read: async () => ({ stop: null, switch: true }) }, 'switch_on'],
  ['a stop file that cannot be read blocks a new approval', fileControls(tmpdir(), { run_id: 'r_exec' }, { stat: async path => {
    if (path === tmpdir()) return { isDirectory: () => true };
    if (path.endsWith('stop-r_exec')) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    throw Object.assign(new Error('absent'), { code: 'ENOENT' });
  } }), 'stop_unreadable'],
]) {
  test(`${name}: the yes becomes code's no, and nothing can execute`, async t => {
    const dir = fresh(t);
    const c = captureCase();
    const sim = openSim(dir, {}, c);
    const header = { run_id: 'r_exec', case_id: c.key.case_id, world_version: c.key.world_version, world: 'simulated' };
    const log = createRunLog(runLogPath(dir), header);
    onEnd(t, () => { sim.close(); log.close('crashed'); });
    log.append('proposal', { turn: 1, forced: false, arguments: c.proposal });
    const priced = await pricedProposal(c.proposal, { backend: sim.backend });
    const decision = await decide({ controls, log, header, priced, backend: sim.backend, by: fixedRule(priced) });
    assert.deepEqual(decision, { approved: false, provenance: 'code', reason });
    const result = await execute({ controls: NO_CONTROLS, log, events: readEvents(runLogPath(dir)), proposal: c.proposal, backend: sim.backend });
    assert.equal(result.refusal, 'not_approved');
    assert.equal(landedWrites(dir).length, 0);
  });
}

test('file controls: absent files are off, present files are on, and a path that cannot be read is unreadable', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-controls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(await readControls(fileControls(dir, { run_id: 'r_1' })), { halt: null });
  writeFileSync(join(dir, 'stop-r_2'), '');
  assert.deepEqual(await readControls(fileControls(dir, { run_id: 'r_1' })), { halt: null }, 'another run\'s stop');
  assert.deepEqual(await readControls(fileControls(dir, { run_id: 'r_2' })), { halt: 'stop' });
  mkdirSync(join(dir, 'switch'));
  assert.deepEqual(await readControls(fileControls(dir, { run_id: 'r_2' })), { halt: 'switch' }, 'the switch is named over a stop');
  // A path no file system accepts: the read fails with something other than "absent".
  assert.deepEqual(await readControls(fileControls(`${dir}\0`, { run_id: 'r_1' })), { halt: 'unreadable' });
  // A controls folder that is not there is unreadable, not every control off.
  assert.deepEqual(await readControls(fileControls(join(dir, 'missing'), { run_id: 'r_1' })), { halt: 'unreadable' });
  assert.deepEqual(await readControls({ read: async () => ({ stop: null, switch: true }) }), { halt: 'switch' }, 'the switch is named over an unreadable stop');
  assert.throws(() => fileControls(dir, 'r_1'), /run log header/);
});

test('file controls: a restarted run honours a stop named by its own run id or by the run it restarts', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-controls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = { run_id: 'r_1' };
  const restart = { run_id: restartId(first.run_id), attempt: 2, restart_of: { run_id: first.run_id, head: 'h' } };
  const other = { run_id: restartId('r_2'), attempt: 2, restart_of: { run_id: 'r_2', head: 'h' } };
  assert.deepEqual(await readControls(fileControls(dir, restart)), { halt: null });
  writeFileSync(join(dir, `stop-${first.run_id}`), '');
  assert.deepEqual(await readControls(fileControls(dir, restart)), { halt: 'stop' }, 'the stop the merchant named before the restart');
  assert.deepEqual(await readControls(fileControls(dir, other)), { halt: null }, 'another case\'s restart');
  rmSync(join(dir, `stop-${first.run_id}`));
  writeFileSync(join(dir, `stop-${restart.run_id}`), '');
  assert.deepEqual(await readControls(fileControls(dir, restart)), { halt: 'stop' }, 'the stop named by the restart\'s own id');
  assert.deepEqual(await readControls(fileControls(dir, first)), { halt: null }, 'the restart\'s stop is not the first run\'s');
});
