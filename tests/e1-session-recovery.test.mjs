import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { restartId } from '../e1/run.mjs';
import { cardinality, ZERO, sha256, verifyChain } from '../e1/run-log.mjs';
import { readSession } from '../e1/session-log.mjs';
import { possibleNows } from '../e1/world.mjs';
import { fresh, killedWhen, onEnd } from './helpers/e1-exec-case.mjs';
import { decision, fixture, openCrashSession, waitHours } from './helpers/e1-session-crash.mjs';

const trace = dir => readFileSync(join(dir, 'session.jsonl'), 'utf8');
const chain = (dir, id) => {
  const result = verifyChain(readFileSync(join(dir, 'runs', `${id}.jsonl`), 'utf8'));
  assert.ok(result.ok);
  return result;
};
const kill = (dir, mode) => killedWhen('tests/helpers/e1-session-crash.mjs', [dir, mode]);
const of = (events, type) => events.filter(e => e.type === type);
const controlFolder = dir => { const path = join(dir, 'control'); mkdirSync(path); return path; };
const opened = (t, dir, mode) => {
  const run = openCrashSession(dir, mode);
  onEnd(t, run.close);
  return run;
};

// Preserve all user-visible records. Remove only hash links to run logs, which include wall timings, and the
// extra attempt history which is asserted separately below. Compare everything after the durable boundary.
const after = (session, cursor) => session.events().slice(cursor).map(e => {
  const row = { ...e, prev: null };
  if (e.runs) row.runs = e.runs.filter(r => r.status !== 'crashed').map(r => ({ ...r, head: null, run_id: e.run_id }));
  if (e.run) row.run = { ...e.run, head: null, run_id: e.run_id, seq: null };
  return row;
});

test('a killed investigation keeps its durable clock and restarts once inside the same dip', async t => {
  const dir = fresh(t);
  const controlDir = controlFolder(dir);
  await kill(dir, 'mid-run');
  const prefix = trace(dir), before = readSession(join(dir, 'session.jsonl'));
  const [started] = of(before, 'run_started'), original = chain(dir, started.run_id);
  const at = fixture.key.now + waitHours * 3600;
  assert.equal(of(original.events, 'call_outcome').at(-1).clock, at);
  assert.equal(of(original.events, 'closed').length, 0);
  const torn = '{"type":"send_';
  appendFileSync(join(dir, 'runs', started.run_id + '.jsonl'), torn);
  const { session, claimed, starts } = opened(t, dir);
  assert.equal(await session.advance('6h'), null);
  assert.equal(session.now(), at);
  const days = fixture.world.version.future_days * 86400;
  assert.deepEqual(starts, [{ now: at, horizon: Math.min(fixture.key.now, possibleNows(fixture.world).at(-1)) + days }]);
  const retry = restartId(started.run_id), first = chain(dir, started.run_id), second = chain(dir, retry);
  assert.deepEqual(first.events.slice(0, original.events.length), original.events);
  assert.equal(first.events.at(-1).status, 'crashed');
  assert.deepEqual(first.events.at(-1).torn, { bytes: Buffer.byteLength(torn), sha256: sha256(torn) });
  assert.deepEqual(cardinality(first.events), []);
  assert.deepEqual(second.events[0].restart_of, { run_id: started.run_id, head: first.head });
  assert.equal(second.events[0].attempt, 2);
  assert.equal(of(second.events, 'send_intent')[0].clock, at);
  assert.ok(claimed(started.run_id) && claimed(retry));
  assert.equal(session.state().dip.investigations, started.n);
  assert.deepEqual(of(session.events(), 'run_closed')[0].runs, [
    { run_id: started.run_id, status: 'crashed', head: first.head },
    { run_id: retry, status: 'proposed', head: second.head },
  ]);
  assert.equal(trace(dir).slice(0, prefix.length), prefix);
  const { session: straight } = opened(t, controlDir, 'with-wait');
  await straight.advance('6h');
  await decision(straight, false);
  await decision(session, false);
  assert.deepEqual(after(session, before.length), after(straight, before.length));
});

test('a proposal keeps waiting after a kill with the same notice, price and expiry', async t => {
  const dir = fresh(t), controlDir = controlFolder(dir);
  await kill(dir, 'awaiting');
  const prefix = trace(dir), before = readSession(join(dir, 'session.jsonl'));
  const [ready, warning] = of(before, 'notice');
  assert.deepEqual([ready.template, warning.template], ['proposal_ready', 'expiry_soon']);
  const { session, claimed } = opened(t, dir);
  assert.equal(session.now(), warning.at);
  assert.equal(session.runLog(ready.run_id).head, chain(dir, ready.run_id).head);
  assert.equal(trace(dir), prefix);
  const result = await decision(session);
  assert.equal(result.approved, true);
  assert.equal(result.landed, 'verified');
  assert.equal(result.run.run_id, ready.run_id);
  const { events } = chain(dir, ready.run_id);
  assert.deepEqual(cardinality(events), []);
  assert.equal(of(events, 'priced_proposal').length, 1);
  assert.equal(of(events, 'decision')[0].approval.priced_hash, ready.figures.priced_hash);
  assert.ok(!claimed(restartId(ready.run_id)));
  assert.deepEqual(of(session.events(), 'notice'), [ready, warning]);
  const { session: straight } = opened(t, controlDir, 'with-wait');
  await straight.advance('1h');
  await straight.advance('next_event');
  await decision(straight);
  const uninterrupted = chain(controlDir, ready.run_id).events.at(-1);
  const resumed = events.at(-1);
  assert.ok(uninterrupted.calls > 0);
  for (const field of ['calls', 'turns', 'spent_micros']) assert.equal(resumed[field], uninterrupted[field], field);
  await Promise.all([session.advance('next_event'), straight.advance('next_event')]);
  assert.deepEqual(after(session, before.length), after(straight, before.length));
});

test('a killed claim with no header uses the one retry, and a killed retry never claims again', async t => {
  const dir = fresh(t);
  await kill(dir, 'after-claim');
  const [started] = of(readSession(join(dir, 'session.jsonl')), 'run_started');
  const first = started.run_id, second = restartId(first);
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  try { assert.ok(budget.claimed(first)); assert.ok(!budget.claimed(second)); } finally { budget.close(); }
  await kill(dir, 'after-claim');
  const { session, claimed } = opened(t, dir);
  assert.equal(await session.advance('1h'), null);
  assert.ok(claimed(first) && claimed(second));
  assert.deepEqual(readdirSync(join(dir, 'runs')), []);
  assert.equal(of(session.events(), 'run_started').length, 1);
  assert.deepEqual(of(session.events(), 'run_closed').map(e => [e.status, e.outcome]), [['crashed', 'not_scored']]);
  assert.deepEqual(of(session.events(), 'dip_closed').map(e => e.reason), ['failed']);
});

test('a claimed first attempt without a header points the retry to a zero head', async t => {
  const dir = fresh(t);
  await kill(dir, 'after-claim');
  const { session } = opened(t, dir);
  await session.advance('1h');
  const [started] = of(session.events(), 'run_started');
  const retry = chain(dir, restartId(started.run_id));
  assert.deepEqual(retry.events[0].restart_of, { run_id: started.run_id, head: ZERO });
  await decision(session, false);
});

test('a fix already closed at the kill is recorded once without replaying operations', async t => {
  const dir = fresh(t);
  await kill(dir, 'after-run-close');
  const before = readSession(join(dir, 'session.jsonl'));
  assert.equal(of(before, 'fix_finished').length, 0);
  const [ready] = of(before, 'notice'), { events, head } = chain(dir, ready.run_id);
  assert.ok(of(events, 'op_outcome').length > 0);
  const { session } = opened(t, dir);
  const [finished] = of(session.events(), 'fix_finished');
  assert.deepEqual([finished.execution, finished.landed, finished.run.head], ['applied', 'verified', head]);
  await assert.rejects(decision(session), /no longer awaiting/);
  assert.equal(await session.advance('1h'), null);
  assert.equal(of(session.events(), 'watch_started').length, 1);
  assert.equal(of(session.events(), 'fix_finished').length, 1);
  assert.deepEqual(chain(dir, ready.run_id).events, events);
});

test('a price saved before run_closed keeps its original attempt and proposal', async t => {
  const dir = fresh(t);
  await kill(dir, 'after-price');
  const before = readSession(join(dir, 'session.jsonl'));
  assert.equal(of(before, 'run_closed').length, 0);
  const [started] = of(before, 'run_started'), priced = chain(dir, started.run_id);
  assert.equal(priced.events.at(-1).type, 'priced_proposal');
  const { session, claimed } = opened(t, dir);
  assert.equal(await session.advance('1h'), null);
  assert.equal(session.runLog(started.run_id).head, priced.head);
  assert.ok(!claimed(restartId(started.run_id)));
  assert.deepEqual(of(session.events(), 'run_closed')[0].runs, [{ run_id: started.run_id, head: priced.head, status: 'proposed' }]);
  const [notice] = of(session.events(), 'notice');
  assert.equal(notice.template, 'proposal_ready');
  assert.equal(notice.figures.priced.expiry, priced.events.at(-1).expiry);
  await decision(session, false);
  assert.deepEqual(cardinality(chain(dir, started.run_id).events), []);
});

for (const [mode, template, next] of [['after-price-no-cause', 'no_cause', 'watch_started'], ['after-price-wait', 'wait', 'recheck_set']]) {
  test(`a saved no-effect price resumes its ${template} flow after a kill`, async t => {
    const dir = fresh(t);
    await kill(dir, mode);
    const [started] = of(readSession(join(dir, 'session.jsonl')), 'run_started');
    const price = chain(dir, started.run_id);
    assert.equal(price.events.at(-1).type, 'priced_proposal');
    const { session, claimed, close } = opened(t, dir);
    assert.equal(await session.advance('1h'), null);
    assert.ok(!claimed(restartId(started.run_id)));
    const [closed] = of(session.events(), 'run_closed');
    assert.ok(!Object.hasOwn(closed, 'expiry'));
    const result = chain(dir, started.run_id);
    assert.deepEqual(result.events.slice(0, price.events.length), price.events);
    assert.deepEqual(cardinality(result.events), []);
    assert.equal(of(result.events, 'priced_proposal').length, 1);
    const [decisionEvent] = of(result.events, 'decision');
    assert.equal(decisionEvent.approval.provenance, 'fixed_rule');
    assert.equal(decisionEvent.prev, price.head);
    assert.deepEqual(of(session.events(), 'notice').map(e => [e.template, e.urgency]), [[template, 'quiet']]);
    assert.equal(of(session.events(), next).length, 1);
    const saved = trace(dir);
    close();
    const again = openCrashSession(dir);
    try {
      assert.equal(again.session.state().dip.last.expiry, null);
      assert.equal(trace(dir), saved);
    } finally { again.close(); }
  });
}
