// Ticket 27b: no cause, wait, the re-check and the watch close a dip, and the run cap ends one. Investigations are real
// code-policy runs (runCase, the toolset, the loop and the run log) on the session's simulator of the baseline world;
// every hour and figure is taken from that world (its crossing windows, measure() and its orders), never typed in.
// The watch is a stub that answers what each test needs, except where the real one (ticket 22a) is named.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { inbox } from '../e1/notices.mjs';
import { cardinality, verifyChain } from '../e1/run-log.mjs';
import { ist } from '../e1/tools/core.mjs';
import { codeInvestigator } from '../e1/session-investigate.mjs';
import { readSession } from '../e1/session-log.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { RUN_CAP, openSession } from '../e1/session.mjs';
import { crossingWindows, measure, storeRevenue } from '../e1/trigger.mjs';
import { WATCH } from '../e1/watch.mjs';
import { buildWorld, fromStoreTime, possibleNows } from '../e1/world.mjs';

const HOUR = 3600, DAY = 86400;
const world = buildWorld({ seed: 'baseline', rows: loadDaily() });
const windows = crossingWindows(world);
const [w1, w2] = windows;
const of = (events, type) => events.filter(e => e.type === type);
const after = (events, e) => events.filter(x => x.seq > e.seq);

// A propose call with no effects: no cause, or a wait until `hours` after the run's now.
const proposal = recheck_at => ({ cause: 'none', cause_note: null, summary: 'The store is in its normal rhythm.', evidence_ids: [],
  effects: [], recheck_at, side_findings: [], asks: [] });
const noCause = async function* () { yield [['propose', proposal(null)]]; };
const waitFor = hours => async function* (trigger) { yield [['propose', proposal(fromStoreTime(trigger.now.replace(' ', 'T')) + hours * HOUR)]]; };

// A watch that answers `results` in turn and records what it was asked.
const stubWatch = results => {
  const asked = [];
  return { asked, name: 'stub', dueAt: SESSION_WATCH.dueAt, stamp: async args => { asked.push(args); return { windows: [], ...results.shift() }; } };
};

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-session-watch-'));
  const closers = [];
  t.after(() => { for (const close of closers.reverse()) close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, onEnd: close => closers.push(close) };
}

function open(t, { policy, watch, start = w1.rearms_at, dir: at } = {}) {
  const { dir, onEnd } = at ? { dir: at, onEnd: () => {} } : fresh(t);
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), 0);
  const session = openSession({ dir, sessionId: 's1', world, start, lockPath: join(dir, 'batch.lock'), watch,
    investigate: codeInvestigator({ name: 'test', policy, budget }) });
  let closed = false;
  const close = () => { if (!closed) { closed = true; session.close(); budget.close(); } };
  if (at) t.after(close); else onEnd(close);
  return { session, dir, close };
}
const runEvents = (dir, runId) => verifyChain(readFileSync(join(dir, 'runs', `${runId}.jsonl`), 'utf8')).events;

test('no cause closes its run by the fixed rule, is told quietly and watched; resolved or uncertain closes the dip `watch`', async t => {
  for (const stamp of [{ fixed: 'resolved', reason: null }, { fixed: 'uncertain', reason: 'between_thresholds' }]) {
    const watch = stubWatch([stamp]);
    const { session, dir } = open(t, { policy: noCause, watch });
    await session.advance('next_event');
    let events = session.events();
    const [closed] = of(events, 'run_closed');
    assert.deepEqual([closed.at, closed.status, closed.effects, closed.recheck_at], [w2.opens_at, 'proposed', 0, null]);
    // The run log is whole and closed before the session names its head: the fixed rule's yes, no watch inside it.
    const run = runEvents(dir, 's1-d1-i1');
    assert.deepEqual(cardinality(run), []);
    assert.equal(run.find(e => e.type === 'decision').approval.provenance, 'fixed_rule');
    assert.equal(of(run, 'watch_window').length, 0);
    // Priced against the dip the session opened, not the world's gap at some other hour.
    assert.equal(run.find(e => e.type === 'priced_proposal').gap_paise, of(events, 'trigger')[0].record.gap_paise);
    assert.equal(closed.runs[0].head, verifyChain(readFileSync(join(dir, 'runs', 's1-d1-i1.jsonl'), 'utf8')).head);
    const [told, started] = after(events, closed);
    assert.deepEqual([told.type, told.template, told.urgency, told.figures.watch_from], ['notice', 'no_cause', 'quiet', closed.at]);
    assert.deepEqual([started.type, started.from, started.due], ['watch_started', closed.at, closed.at + WATCH.windows * DAY]);

    assert.equal((await session.advance('next_event')).to, started.due);
    events = session.events();
    assert.deepEqual(watch.asked.map(a => [a.from, a.now]), [[started.from, started.due]]);
    const [stamped] = of(events, 'watch_stamp'), [quiet, close] = after(events, stamped);
    assert.deepEqual([stamped.fixed, stamped.reason, stamped.from], [stamp.fixed, stamp.reason, started.from]);
    assert.deepEqual([quiet.template, quiet.urgency, quiet.closes, quiet.figures.fixed], ['watch_closed', 'quiet', 'watch', stamp.fixed]);
    assert.deepEqual([close.type, close.reason], ['dip_closed', 'watch']);
    assert.deepEqual(inbox(events).map(n => n.buzz), [false, false]);
  }
});

test('a reopened watch starts a fresh run at once, with no notice of its own', async t => {
  const watch = stubWatch([{ fixed: 'reopened', reason: null }, { fixed: 'resolved', reason: null }]);
  const { session } = open(t, { policy: noCause, watch });
  await session.advance('next_event');
  await session.advance('next_event');
  const events = session.events(), [stamped] = of(events, 'watch_stamp');
  const [next] = after(events, stamped);
  assert.deepEqual([next.type, next.run_id, next.n, next.at], ['run_started', 's1-d1-i2', 2, stamped.at]);
  assert.equal(of(events, 'dip_closed').length, 0);
  assert.deepEqual(of(events, 'notice').map(n => n.template), ['no_cause', 'no_cause']);
});

test("a stamp ends its watch: a fresh run that waits runs to its re-check, not to the old watch's end again", async t => {
  let runs = 0;
  const policy = (...args) => (runs++ === 0 ? noCause : waitFor(1))(...args);
  const { session } = open(t, { policy, watch: stubWatch([{ fixed: 'reopened', reason: null }]) });
  await session.advance('next_event');
  await session.advance('next_event');
  const [timer] = of(session.events(), 'recheck_set');
  assert.equal((await session.advance('next_event')).to, timer.recheck_at);
  assert.equal(of(session.events(), 'watch_stamp').length, 1);
});

test('a wait is told quietly and sets a re-check; one that still crosses starts a fresh run, one that does not starts the watch', async t => {
  // From the world: one hour after the dip opens it still crosses; at the hour it re-arms it does not.
  const crossing = w2.opens_at + HOUR, clear = w2.rearms_at;
  assert.ok(measure(world, crossing).crosses && !measure(world, clear).crosses);
  for (const [at, crosses] of [[crossing, true], [clear, false]]) {
    const { session } = open(t, { policy: waitFor((at - w2.opens_at) / HOUR), watch: stubWatch([{ fixed: 'resolved', reason: null }]) });
    await session.advance('next_event');
    let events = session.events();
    const [closed] = of(events, 'run_closed'), [told, timer] = after(events, closed);
    assert.equal(closed.recheck_at, at);
    assert.deepEqual([told.template, told.urgency, told.figures.recheck_at], ['wait', 'quiet', at]);
    assert.ok(told.text.includes(`look again at ${ist(at).slice(0, 16)} IST.`), told.text);
    assert.deepEqual([timer.type, timer.recheck_at], ['recheck_set', at]);
    assert.equal((await session.advance('next_event')).to, at);
    events = session.events();
    const [recheck] = of(events, 'recheck'), [next] = after(events, recheck);
    assert.deepEqual([recheck.at, recheck.crosses], [at, crosses]);
    if (crosses) assert.deepEqual([next.type, next.run_id], ['run_started', 's1-d1-i2']);
    else assert.deepEqual([next.type, next.from, next.due], ['watch_started', at, at + WATCH.windows * DAY]);
  }
});

test(`a dip that still crosses at every re-check closes \`run_cap\` with the failure notice instead of a run ${RUN_CAP + 1}`, async t => {
  for (let h = 1; h <= RUN_CAP; h += 1) assert.ok(w2.hours.includes(w2.opens_at + h * HOUR), `the dip still crosses ${h} h on`);
  const { session } = open(t, { policy: waitFor(1), watch: stubWatch([]) });
  await session.advance('next_event');
  while (session.state().dip) await session.advance('next_event');
  const events = session.events();
  assert.equal(of(events, 'run_started').length, RUN_CAP);
  const failed = of(events, 'notice').at(-1);
  assert.deepEqual([failed.template, failed.urgency, failed.figures.reason, failed.closes, failed.at], ['failed', 'urgent', 'run_cap', 'run_cap', w2.opens_at + RUN_CAP * HOUR]);
  assert.deepEqual(of(events, 'dip_closed').map(e => e.reason), ['run_cap']);
  assert.ok(failed.text.includes(`already run ${RUN_CAP} times`), failed.text);
});

test("a re-check past the clock's end is taken at its end, and the dip still closes", async t => {
  const horizon = possibleNows(world).at(-1) + world.version.future_days * DAY;
  const crosses = measure(world, horizon).crosses;
  const { session } = open(t, { policy: waitFor((horizon - w2.opens_at) / HOUR + 24), watch: stubWatch([{ fixed: 'uncertain', reason: 'insufficient_future' }]) });
  await session.advance('next_event');
  assert.ok(of(session.events(), 'recheck_set')[0].recheck_at > horizon);
  assert.equal((await session.advance('next_event')).to, horizon);
  const events = session.events();
  assert.deepEqual(of(events, 'recheck').map(e => [e.at, e.crosses]), [[horizon, crosses]]);
  // Still crossing: a fresh run has no "now" left. Clear: the watch from the clock's end is stamped there at once.
  assert.deepEqual(of(events, 'dip_closed').map(e => e.reason), [crosses ? 'failed' : 'watch']);
  assert.equal(session.state().dip, null);
});

test('a fresh run the world has no "now" for sends the failure notice and closes the dip `failed`', async t => {
  const last = windows.at(-1), lastNow = possibleNows(world).at(-1);
  assert.ok(SESSION_WATCH.dueAt(last.opens_at) > lastNow, 'the last window\'s watch ends after the last possible "now"');
  const { session } = open(t, { policy: noCause, watch: stubWatch([{ fixed: 'reopened', reason: null }]), start: windows.at(-2).rearms_at });
  await session.advance('next_event');
  assert.equal(of(session.events(), 'dip_opened')[0].at, last.opens_at);
  await session.advance('next_event');
  const failed = of(session.events(), 'notice').at(-1);
  assert.deepEqual([failed.figures.reason, failed.closes], ['past_last_now', 'failed']);
  assert.deepEqual(of(session.events(), 'dip_closed').map(e => e.reason), ['failed']);
});

test("the session's watch is ticket 22a's: two 24 h windows of store revenue from the watch's start", async t => {
  const { session } = open(t, { policy: noCause, watch: SESSION_WATCH });
  await session.advance('next_event');
  await session.advance('next_event');
  const [started] = of(session.events(), 'watch_started'), [stamped] = of(session.events(), 'watch_stamp');
  assert.deepEqual(stamped.windows.map(w => [w.from, w.to, w.revenue_paise]),
    [0, 1].map(i => [started.from + i * DAY, started.from + (i + 1) * DAY, storeRevenue(world, started.from + i * DAY, started.from + (i + 1) * DAY)]));
  assert.ok(['resolved', 'uncertain'].includes(stamped.fixed), `this window's watch: ${stamped.fixed} (${stamped.reason})`);
});

test('a session killed between any two lines of a no-cause dip takes the step its log owes, and writes the same bytes', async t => {
  const stamps = () => stubWatch([{ fixed: 'resolved', reason: null }]);
  const whole = open(t, { policy: noCause, watch: stamps() });
  await whole.session.advance('next_event');
  await whole.session.advance('next_event');
  whole.close();
  const lines = readFileSync(join(whole.dir, 'session.jsonl'), 'utf8').split('\n').slice(0, -1);
  const types = lines.map(l => JSON.parse(l).type);
  assert.ok(['notice', 'watch_started', 'watch_stamp', 'dip_closed'].every(x => types.includes(x)), types.join());
  // A run log holds wall-time fields, so a run made again ends at another head, and every session line after it
  // chains to other bytes: lines are compared without their chain and run heads. 27a's stub runs compare bytes.
  const content = e => JSON.stringify({ ...e, prev: null, ...(e.runs && { runs: e.runs.map(r => ({ ...r, head: null })) }) });
  // The step a cut owes ends where the clock would next move: the next clock_advance, or the end.
  const settled = k => { let j = k; while (j < lines.length && types[j] !== 'clock_advance') j += 1; return j; };
  for (let k = 2; k < lines.length; k += 1) {
    if (types[k - 1] === 'run_started' || types[k] === 'clock_advance') continue; // 27d's, or nothing owed
    const { dir, onEnd } = fresh(t);
    onEnd(() => {});
    writeFileSync(join(dir, 'session.jsonl'), `${lines.slice(0, k).join('\n')}\n`);
    const { session, close } = open(t, { policy: noCause, watch: stamps(), dir });
    assert.equal(await session.advance('1h'), null, `cut after line ${k}`);
    close();
    assert.deepEqual(readSession(join(dir, 'session.jsonl')).map(content), lines.slice(0, settled(k)).map(l => content(JSON.parse(l))), `cut after line ${k} (${types[k - 1]})`);
  }
});
