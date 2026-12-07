// Ticket 27a (section 8 decisions 5, 6, 9 and 10): a demo session, the merchant's side of the trigger. One case
// clock for the whole session (decision `shared-clock`): it moves only by `advance` (1 h, 6 h or to the next event)
// and by a run's own `wait`, never with wall time. Each hour the clock reaches, code checks the trigger: an armed
// store with no open dip opens one when the trailing 24 h crosses (its trigger record goes into the session log) and
// an investigation starts at once; crossings inside an open dip do nothing; once a dip has closed, the store re-arms
// when the trailing 24 h is back within the re-arm margin. An advance stops at the first hour where one of these is
// due (`stop-at-event`), so every line is written at the hour it happened.
//
// Everything the session knows is in its log: `sessionState` rebuilds the open dip, the clock and the counts from
// the events alone, so a session reopened on its log carries on where it stood. The global batch lock (`batch-lock`)
// makes it the only writer, and keeps a batch from running beside it, so admission's count of runs in flight stays
// the whole machine's.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { NAME, takeBatchLock } from './batch.mjs';
import { openCaseClock } from './clock.mjs';
import { dipFigures, notice } from './notices.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { openSessionLog } from './session-log.mjs';
import { measure, triggerRecord } from './trigger.mjs';
import { possibleNows } from './world.mjs';

const HOUR = 3600, DAY = 86400;
// Section 8 decision 5: at most this many investigations a dip (one runCase each, its void restart included).
export const RUN_CAP = 3;
export const ADVANCES = Object.freeze({ '1h': HOUR, '6h': 6 * HOUR });

// The session as its events leave it: the case clock's reading, whether the store is armed, the open dip (null when
// none), how many dips have opened, a trigger written at the current hour whose dip has not opened yet (null when
// none), and the investigation started but not closed (null when none). A dip remembers its last investigation and
// the run whose failure notice it already holds.
export function sessionState(events) {
  const s = { now: events[0].start, armed: true, dip: null, dips: 0, trigger: null, inFlight: null };
  for (const e of events.slice(1)) {
    s.now = e.type === 'clock_advance' ? e.to : e.at;
    if (e.type === 'trigger') s.trigger = { at: e.at, record: e.record };
    else if (e.type === 'dip_opened') {
      Object.assign(s, { armed: false, dips: e.dip, dip: { n: e.dip, opened_at: e.at, record: s.trigger.record, investigations: 0, last: null, noticed: null }, trigger: null });
    } else if (e.type === 'run_started') { s.dip.investigations = e.n; s.inFlight = e.run_id; }
    else if (e.type === 'run_closed') { s.inFlight = null; s.dip.last = { run_id: e.run_id, outcome: e.outcome, status: e.status }; }
    else if (e.type === 'notice' && e.template === 'failed') s.dip.noticed = e.run_id;
    else if (e.type === 'dip_closed') s.dip = null;
    else if (e.type === 'dip_rearmed') s.armed = true;
  }
  return s;
}

const headOf = path => verifyChain(readFileSync(path, 'utf8')).head;

// The clock an investigation runs on: the session's, so a run's `wait` moves the session, but ending where a case's
// clock would, `future_days` after the run starts (or at the session's end, if sooner), so a session run waits no
// longer than an eval run and its wait tool states the same hours left.
function runClock(clock, days) {
  const horizon = Math.min(clock.horizon, clock.now() + days * DAY);
  return Object.freeze({ horizon, now: clock.now, advance(seconds) {
    requireThat(clock.now() + seconds <= horizon, `case clock: ${clock.now()} + ${seconds} s is past the run's horizon ${horizon}`);
    return clock.advance(seconds);
  } });
}

// Opens session `sessionId` in `dir` on `world`, starting at `start`, one of the world's possible "now"s.
// `investigate({ runId, dip, record, clock, dir })` runs one investigation on a run clock over this session's and
// returns runCase's `{ outcome, result, runs, log }`; `lockPath` is the global batch lock. A session already in `dir`
// is reopened on its log, which must name the same world and start, and finishes any step its log left half done
// before its clock moves again.
export function openSession({ dir, sessionId, world, start, lockPath, investigate }) {
  requireThat(NAME.test(sessionId), `session: bad session id ${sessionId}`);
  requireThat(typeof investigate === 'function', 'session: `investigate` is required');
  // One clock until the world's last record (`shared-clock`), so a run late in the session still has its days. It
  // opens before the log, so a bad `start` leaves no header behind.
  const nows = possibleNows(world), days = world.version.future_days;
  const clock = openCaseClock({ world, now: start, horizon: nows.at(-1) + days * DAY });
  const release = once(takeBatchLock(lockPath));
  let log;
  try {
    mkdirSync(join(dir, 'runs'), { recursive: true });
    const header = { session_id: sessionId, world_version: world.version.id, world_hash: world.hash, start, run_cap: RUN_CAP };
    const opened = openSessionLog(join(dir, 'session.jsonl'), header);
    log = opened.log;
    const events = opened.events;
    const state = () => sessionState(events);
    const behind = state().now - start;
    if (behind > 0) clock.advance(behind);
    const canStart = new Set(nows);
    // A proposed run's log, held open by runCase with its writer lock, kept for the approval that takes it further.
    const openRuns = new Map();
    const write = (type, fields) => { const event = log.append(type, { at: clock.now(), ...fields }); events.push(event); return event; };

    // Whether something is due at hour `h` with no dip open: a crossing (only at an hour that can be a case's "now",
    // where a run can start) when armed, a re-arm when not.
    const due = (s, h) => s.dip === null && (s.armed ? canStart.has(h) && measure(world, h).crosses : measure(world, h).rearmed);

    // One investigation of the open dip, from `run_started` (on disk before the run exists) to `run_closed`, which
    // binds each run log's head as the investigation left it into the session's chain.
    const investigateDip = async s => {
      const n = s.dip.investigations + 1, runId = `${sessionId}-d${s.dip.n}-i${n}`;
      write('run_started', { dip: s.dip.n, run_id: runId, n });
      const out = await investigate({ runId, dip: s.dip.n, record: s.dip.record, clock: runClock(clock, days), dir: join(dir, 'runs') });
      if (out.log) openRuns.set(runId, out.log);
      write('run_closed', { dip: s.dip.n, run_id: runId, outcome: out.outcome, status: out.result?.status ?? null,
        runs: out.runs.map(r => ({ run_id: r.run_id, status: r.status, head: headOf(r.path) })) });
    };

    // Takes the one step the log owes at the hour the clock stands at, and answers whether it took one. Each step
    // is decided from the log alone, so a session killed between two lines takes the same step when reopened.
    const step = async () => {
      const s = state(), dip = s.dip;
      requireThat(s.inFlight === null, `session: investigation ${s.inFlight} was left open`);
      if (dip && dip.investigations === 0) { await investigateDip(s); return true; }
      // runCase returns `proposed` only for a scored case; 27b and 27c take a proposal further, so until then a
      // proposed run leaves its dip open. Any other end is the urgent failure notice (the dip, why the investigation
      // couldn't finish, what to check by hand), then the dip closes `failed`.
      if (dip && dip.last.status !== 'proposed') {
        const { run_id: runId, outcome, status } = dip.last;
        if (dip.noticed !== runId) {
          write('notice', { dip: dip.n, run_id: runId, ...notice('failed', { ...dipFigures(dip.record), outcome, reason: outcome === 'not_admitted' ? outcome : status }) });
        } else write('dip_closed', { dip: dip.n, reason: 'failed' });
        return true;
      }
      if (s.trigger?.at === s.now) { write('dip_opened', { dip: s.dips + 1 }); return true; }
      if (!due(s, s.now)) return false;
      if (!s.armed) { write('dip_rearmed', {}); return true; }
      const bytes = triggerRecord(world, s.now);
      write('trigger', { record: JSON.parse(bytes), record_sha256: sha256(bytes) });
      return true;
    };
    const settle = async () => { let took = false; while (await step()) took = true; return took; };

    return {
      events: () => [...events],
      state,
      now: () => clock.now(),
      // The open log of a proposed run, or undefined.
      runLog: runId => openRuns.get(runId),
      // Moves the case clock `by` ('1h', '6h' or 'next_event'), stopping at the first hour where something is due,
      // then acts on it, and returns the `clock_advance` line. When the hour the clock stands at still owes a step (the
      // session's first hour, or a step a killed session left half done), that step is taken instead and the clock
      // stays: the answer is null. Refused, with nothing written: an investigation left open (a crash; ticket 27d
      // settles it), a clock at its end, or 'next_event' with nothing due before the end.
      async advance(by) {
        requireThat(Object.hasOwn(ADVANCES, by) || by === 'next_event', `session: advance by 1h, 6h or next_event, not ${by}`);
        if (await settle()) return null;
        const s = state();
        const limit = Math.min(by === 'next_event' ? clock.horizon : s.now + ADVANCES[by], clock.horizon);
        requireThat(limit > s.now, `session: the case clock ended at ${clock.horizon}`);
        let to = limit;
        for (let h = s.now + HOUR; h <= limit; h += HOUR) if (due(s, h)) { to = h; break; }
        requireThat(by !== 'next_event' || due(s, to), 'session: nothing is due before the end of the case clock');
        const line = write('clock_advance', { at: s.now, to, by });
        clock.advance(to - s.now);
        await settle();
        return line;
      },
      // A proposed run's log stays open (its approval comes in 27c) and keeps its lock until this process ends.
      close() { log.close(); release(); },
    };
  } catch (error) {
    log?.close();
    release();
    throw error;
  }
}

function once(fn) {
  let done = false;
  return () => { if (!done) { done = true; fn(); } };
}
