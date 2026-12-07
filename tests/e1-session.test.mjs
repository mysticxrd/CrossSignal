// Ticket 27a: the session log, the dip lifecycle on the case clock and the failure notice. Every hour and figure is
// taken from the baseline world (its crossing windows and its trigger records), never typed in. Investigations are
// stubs that write real run logs and close them with a fail status, or leave them open as a proposal would.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { URGENCY, WHY, inbox, inr } from '../e1/notices.mjs';
import { closeNotRun, createRunLog, sha256, verifyChain } from '../e1/run-log.mjs';
import { openSessionLog, readSession } from '../e1/session-log.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { openSession, sessionState } from '../e1/session.mjs';
import { crossingWindows, measure, triggerRecord } from '../e1/trigger.mjs';
import { buildWorld, possibleNows } from '../e1/world.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { reachedFrom } from './helpers/import-walk.mjs';

const HOUR = 3600, DAY = 86400;
const world = buildWorld({ seed: 'baseline', rows: loadDaily() });
const windows = crossingWindows(world);
// Window 1 opens at the first possible "now", where a session cannot check (it checks from the hour after its
// start), so the sessions here start where window 1 re-arms and meet window 2 first.
const [w1, w2, w3] = windows;
const START = w1.rearms_at;
const of = (events, type) => events.filter(e => e.type === type);

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-session-'));
  const open = [];
  t.after(() => { for (const close of open.reverse()) close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, onEnd: close => open.push(close) };
}

// An investigation that ends with `status` (a fail status, or 'proposed', whose run log stays open as runCase leaves
// it) and records what it was given.
function stub(onEnd, { status = 'no_action', outcome = 'scored' } = {}) {
  const calls = [];
  const investigate = async ({ runId, dip, record, clock, dir }) => {
    calls.push({ runId, dip, record, now: clock.now() });
    const path = join(dir, `${runId}.jsonl`), log = createRunLog(path, { run_id: runId, world: 'simulated' });
    if (status !== 'proposed') closeNotRun(log, status);
    else onEnd(() => log.close('crashed'));
    return { outcome, result: { status }, runs: [{ run_id: runId, path, status }], ...(status === 'proposed' && { log }) };
  };
  return { investigate, calls };
}

const open = (dir, onEnd, extra = {}) => {
  const session = openSession({ dir, sessionId: 's1', world, start: START, lockPath: join(dir, 'batch.lock'), watch: SESSION_WATCH, ...extra });
  onEnd(() => session.close());
  return session;
};

test('a dip opens at the first crossing with its trigger record, and its investigation starts at that hour', async t => {
  const { dir, onEnd } = fresh(t);
  const { investigate, calls } = stub(onEnd);
  const session = open(dir, onEnd, { investigate });
  const advance = await session.advance('next_event');
  assert.deepEqual([advance.at, advance.to, advance.by], [START, w2.opens_at, 'next_event']);
  const events = readSession(join(dir, 'session.jsonl'));
  const [trigger] = of(events, 'trigger'), bytes = triggerRecord(world, w2.opens_at);
  assert.equal(trigger.at, w2.opens_at);
  assert.deepEqual(trigger.record, JSON.parse(bytes));
  assert.equal(trigger.record_sha256, sha256(bytes));
  assert.deepEqual(of(events, 'dip_opened').map(e => [e.dip, e.at]), [[1, w2.opens_at]]);
  assert.deepEqual(calls, [{ runId: 's1-d1-i1', dip: 1, record: JSON.parse(bytes), now: w2.opens_at }]);
  const [started] = of(events, 'run_started');
  assert.deepEqual([started.run_id, started.n], ['s1-d1-i1', 1]);
  assert.ok(started.seq < of(events, 'run_closed')[0].seq);
});

test('a 6 h advance stops at a crossing inside it, and a 1 h advance with nothing due moves one hour', async t => {
  const { dir, onEnd } = fresh(t);
  const session = open(dir, onEnd, { investigate: stub(onEnd, { status: 'proposed' }).investigate });
  while (session.now() + 6 * HOUR <= w2.opens_at) await session.advance('6h');
  assert.ok(session.now() < w2.opens_at && session.now() + 6 * HOUR > w2.opens_at, 'the next 6 h passes the crossing');
  const stop = await session.advance('6h');
  assert.equal(stop.to, w2.opens_at);
  const one = await session.advance('1h');
  assert.equal(one.to - one.at, HOUR);
});

test('a failed run closes the dip `failed` with one urgent notice whose figures are the trigger record\'s; nothing is sent', async t => {
  // A void status names its own cause, never the provider's unless it was the provider (Codex, PR 98).
  for (const [status, outcome, reason, why] of [['no_action', 'scored', 'no_action', 'it ended without a usable proposal'],
    ['provider_unavailable', 'not_scored', 'provider_unavailable', WHY.provider_unavailable],
    ['ledger_unavailable', 'not_scored', 'ledger_unavailable', WHY.ledger_unavailable], ['spend_ceiling_reached', 'not_admitted', 'not_admitted', WHY.not_admitted]]) {
    const { dir, onEnd } = fresh(t);
    await open(dir, onEnd, { investigate: stub(onEnd, { status, outcome }).investigate }).advance('next_event');
    const events = readSession(join(dir, 'session.jsonl'));
    const record = JSON.parse(triggerRecord(world, w2.opens_at));
    const [notice] = of(events, 'notice');
    assert.equal(of(events, 'notice').length, 1);
    assert.deepEqual([notice.template, notice.urgency, notice.dip, notice.run_id, notice.at], ['failed', 'urgent', 1, 's1-d1-i1', w2.opens_at]);
    assert.deepEqual([notice.channel, notice.sent, notice.planned], ['simulated_inbox', false, 'whatsapp']);
    assert.deepEqual(notice.figures, { dip_from: record.dip_window.from, dip_to: record.dip_window.to, dip_revenue_paise: record.dip_revenue_paise,
      comparison_revenue_paise: record.comparison_revenue_paise, gap_pct: record.gap_pct, outcome, reason });
    assert.ok(notice.text.includes(`${record.gap_pct}%`) && notice.text.includes(`${inr(record.dip_revenue_paise)},`), notice.text);
    assert.ok(notice.text.includes(`couldn't finish: ${why}.`) && !notice.text.includes(reason), notice.text);
    const [closed] = of(events, 'dip_closed');
    assert.deepEqual([closed.dip, closed.reason], [1, 'failed']);
    assert.ok(notice.seq < closed.seq);
    // The session binds the run log as the investigation left it.
    const [run] = of(events, 'run_closed')[0].runs;
    assert.equal(run.head, verifyChain(readFileSync(join(dir, 'runs', 's1-d1-i1.jsonl'), 'utf8')).head);
    assert.deepEqual(inbox(events).map(n => [n.seq, n.buzz]), [[notice.seq, true]]);
    assert.deepEqual(inbox(events, notice.seq - 1), []);
  }
});

test('a crossing inside an open dip opens nothing', async t => {
  const { dir, onEnd } = fresh(t);
  const { investigate, calls } = stub(onEnd, { status: 'proposed' });
  const session = open(dir, onEnd, { investigate });
  await session.advance('next_event');
  assert.ok(w2.hours.length > 1, 'the window crosses at more than one hour');
  while (session.now() <= w2.hours.at(-1)) {
    const step = await session.advance('6h');
    assert.equal(step.to - step.at, 6 * HOUR, 'no crossing stops the clock while the dip is open');
  }
  const events = session.events();
  assert.equal(of(events, 'dip_opened').length, 1);
  assert.equal(calls.length, 1);
  assert.equal(sessionState(events).dip.n, 1);
  assert.equal(session.runLog('s1-d1-i1').path, join(dir, 'runs', 's1-d1-i1.jsonl'), 'the open log of the proposed run is kept');
});

test('a closed dip re-arms at the first hour the trailing 24 h is back within the margin, and the next crossing opens a new dip', async t => {
  const { dir, onEnd } = fresh(t);
  const session = open(dir, onEnd, { investigate: stub(onEnd).investigate });
  await session.advance('next_event');
  let rearm = w2.opens_at + HOUR;
  while (!measure(world, rearm).rearmed) rearm += HOUR;
  assert.ok(rearm > w2.hours.at(-1), 'crossings come between the close and the re-arm, and open nothing');
  assert.equal((await session.advance('next_event')).to, rearm);
  assert.deepEqual(of(session.events(), 'dip_rearmed').map(e => e.at), [rearm]);
  assert.equal((await session.advance('next_event')).to, w3.opens_at);
  const events = readSession(join(dir, 'session.jsonl'));
  assert.deepEqual(of(events, 'dip_opened').map(e => [e.dip, e.at]), [[1, w2.opens_at], [2, w3.opens_at]]);
  assert.deepEqual(of(events, 'trigger').at(-1).record, JSON.parse(triggerRecord(world, w3.opens_at)));
});

test("a run's own wait moves the session's clock, and a dip it leaves closed re-arms at that hour if the measure says so", async t => {
  const { dir, onEnd } = fresh(t);
  let rearm = w2.opens_at + HOUR;
  while (!measure(world, rearm).rearmed) rearm += HOUR;
  const { investigate } = stub(onEnd);
  // The run waits until the hour the store re-arms, then ends without a proposal.
  const waiting = async args => { args.clock.advance(rearm - args.clock.now()); return investigate(args); };
  const session = open(dir, onEnd, { investigate: waiting });
  await session.advance('next_event');
  const events = session.events();
  assert.deepEqual(of(events, 'run_closed').map(e => e.at), [rearm]);
  assert.deepEqual(of(events, 'dip_closed').map(e => e.at), [rearm]);
  assert.deepEqual(of(events, 'dip_rearmed').map(e => e.at), [rearm]);
  assert.equal(session.now(), rearm);
});

test('the inbox buzzes for urgent notices only', () => {
  const events = [{ type: 'notice', seq: 1, at: START, dip: 1, template: 'failed', urgency: 'urgent', text: 'a' },
    { type: 'notice', seq: 2, at: START, dip: 1, template: 'no_cause', urgency: 'quiet', text: 'b' }];
  assert.deepEqual(inbox(events).map(n => [n.template, n.buzz]), [['no_cause', false], ['failed', true]]);
  assert.deepEqual(Object.entries(URGENCY).filter(([, u]) => u === 'urgent').map(([k]) => k),
    ['proposal_ready', 'expiry_soon', 'failed', 'expired', 'unlanded']);
});

test('a reopened session rebuilds the same state from its log alone', async t => {
  const { dir, onEnd } = fresh(t);
  const first = open(dir, onEnd, { investigate: stub(onEnd).investigate });
  await first.advance('next_event');
  await first.advance('next_event');
  const before = first.state();
  // The batch lock keeps a second writer out while the first is open.
  assert.throws(() => openSession({ dir, sessionId: 's1', world, start: START, lockPath: join(dir, 'batch.lock'), watch: SESSION_WATCH, investigate: stub(onEnd).investigate }),
    /batch_locked/);
  first.close();
  const path = join(dir, 'session.jsonl');
  appendFileSync(path, '{"torn');
  const again = open(dir, onEnd, { investigate: stub(onEnd).investigate });
  assert.deepEqual(again.state(), before);
  assert.equal(again.now(), before.now);
  assert.equal(readFileSync(path, 'utf8').endsWith('\n'), true, 'the torn line was cut');
  assert.equal((await again.advance('next_event')).to, w3.opens_at);
  assert.equal(verifyChain(readFileSync(path, 'utf8')).ok, true);
  again.close();
  assert.throws(() => openSession({ dir, sessionId: 's1', world, start: START + HOUR, lockPath: join(dir, 'batch.lock'), watch: SESSION_WATCH, investigate: stub(onEnd).investigate }),
    /another header/);
});

test('an investigation left open refuses the next advance', async t => {
  const { dir, onEnd } = fresh(t);
  const session = open(dir, onEnd, { investigate: async () => { throw new Error('killed'); } });
  await assert.rejects(session.advance('next_event'), /killed/);
  await assert.rejects(session.advance('1h'), /investigation s1-d1-i1 was left open/);
});

test('the notices and the session log load nothing that could send a message', () => {
  const reached = reachedFrom('e1/notices.mjs', 'e1/session-log.mjs');
  assert.ok(reached.includes('e1/world.mjs') && reached.includes('e1/durable.mjs'), 'the walk follows imports');
  for (const file of reached) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/node:(https?|http2|net|tls|dgram)\b|\bfetch\s*\(/.test(text), `${file} can reach a network`);
    assert.ok(!file.endsWith('provider.mjs'), file);
  }
});

test("the session's one clock runs to the world's last record, never past it; a run's clock keeps its 7 days", () => {
  const nows = possibleNows(world), last = nows.at(-1) + world.version.future_days * DAY;
  assert.equal(openCaseClock({ world, now: START }).horizon, START + world.version.future_days * DAY);
  assert.equal(openCaseClock({ world, now: START, horizon: last }).horizon, last);
  assert.throws(() => openCaseClock({ world, now: START, horizon: last + HOUR }), /outside this world/);
  assert.throws(() => openCaseClock({ world, now: START, horizon: START - HOUR }), /outside this world/);
});

test("an investigation's clock moves the session's but ends 7 days after the run starts, as an eval run's would", async t => {
  const { dir, onEnd } = fresh(t);
  const { investigate } = stub(onEnd);
  let seen;
  const session = open(dir, onEnd, { investigate: async args => {
    seen = { horizon: args.clock.horizon, now: args.clock.now() };
    assert.throws(() => args.clock.advance(args.clock.horizon - args.clock.now() + HOUR), /past the run's horizon/);
    args.clock.advance(HOUR);
    return investigate(args);
  } });
  await session.advance('next_event');
  assert.deepEqual(seen, { now: w2.opens_at, horizon: w2.opens_at + world.version.future_days * DAY });
  assert.equal(session.now(), w2.opens_at + HOUR);
});

test('a bad start or header leaves no session log behind, and frees the lock', t => {
  const { dir } = fresh(t);
  const args = { dir, sessionId: 's1', world, start: START + 1800, lockPath: join(dir, 'batch.lock'), watch: SESSION_WATCH, investigate: async () => null };
  assert.throws(() => openSession(args), /not a possible "now"/);
  assert.throws(() => openSession({ ...args, start: START, world: { ...world, hash: undefined } }), /changed after it was built/);
  assert.throws(() => openSession({ ...args, start: START, world: { ...world, messages: world.messages.slice(1) } }), /changed after it was built/);
  assert.deepEqual(readdirSync(dir).filter(f => f.startsWith('session')), []);
  openSession({ ...args, start: START }).close();
});

test('a session that starts on a crossing opens its dip at that hour, before its clock moves', async t => {
  const { dir, onEnd } = fresh(t);
  const session = openSession({ dir, sessionId: 's1', world, start: w1.opens_at, lockPath: join(dir, 'batch.lock'), watch: SESSION_WATCH, investigate: stub(onEnd).investigate });
  onEnd(() => session.close());
  assert.equal(await session.advance('1h'), null);
  assert.deepEqual(of(session.events(), 'dip_opened').map(e => e.at), [w1.opens_at]);
  assert.equal(session.now(), w1.opens_at);
});

test('a session killed between any two lines finishes the step its log owes, and writes the same bytes', async t => {
  const whole = fresh(t);
  await open(whole.dir, whole.onEnd, { investigate: stub(whole.onEnd).investigate }).advance('next_event');
  const bytes = readFileSync(join(whole.dir, 'session.jsonl'), 'utf8'), lines = bytes.split('\n').slice(0, -1);
  assert.deepEqual(lines.map(l => JSON.parse(l).type),
    ['header', 'clock_advance', 'trigger', 'dip_opened', 'run_started', 'run_closed', 'notice', 'dip_closed']);
  for (let k = 2; k < lines.length; k += 1) {
    if (JSON.parse(lines[k - 1]).type === 'run_started') continue; // an open investigation is ticket 27d's
    const cut = fresh(t);
    writeFileSync(join(cut.dir, 'session.jsonl'), `${lines.slice(0, k).join('\n')}\n`);
    const session = open(cut.dir, cut.onEnd, { investigate: stub(cut.onEnd).investigate });
    assert.equal(await session.advance('1h'), null, `cut after line ${k}`);
    assert.equal(readFileSync(join(cut.dir, 'session.jsonl'), 'utf8'), bytes, `cut after line ${k}`);
  }
});

test('notice rupees keep their paise, and whole rupees stay whole', () => {
  assert.equal(inr(12345650), '₹1,23,456.50');
  assert.equal(inr(12345600), '₹1,23,456');
});

test('the session log refuses what JSON would not carry back as itself', t => {
  const { dir } = fresh(t);
  const { log } = openSessionLog(join(dir, 'session.jsonl'), { session_id: 's1' });
  const sparse = Array(2); sparse[1] = 1; sparse.extra = 2;
  for (const bad of [{ a: sparse }, { a: Object.assign(Array(2), { 1: 1 }) }, { a: undefined }, { a: Number.NaN }, { a: new Date(0) }]) {
    assert.throws(() => log.append('notice', bad), /plain JSON/);
  }
  log.append('notice', { a: [0, 1] });
  log.close();
  assert.deepEqual(readSession(join(dir, 'session.jsonl')).map(e => e.type), ['header', 'notice']);
});
