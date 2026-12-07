// Ticket 27a (section 8 decisions 5, 6, 9 and 10): a demo session, the merchant's side of the trigger. One case
// clock for the whole session (decision `shared-clock`): it moves only by `advance` (1 h, 6 h or to the next event)
// and by a run's own `wait`, never with wall time. Each hour the clock reaches, code checks the trigger: an armed
// store with no open dip opens one when the trailing 24 h crosses (its trigger record goes into the session log) and
// an investigation starts at once; crossings inside an open dip do nothing; once a dip has closed, the store re-arms
// when the trailing 24 h is back within the re-arm margin. An advance stops at the first hour where one of these is
// due (`stop-at-event`), so every line is written at the hour it happened.
//
// Ticket 27b: a proposal with no effects closes its run at once. No cause is told quietly and watched; a wait is told
// quietly and sets a re-check, where code measures the trigger again: a fresh run if it still crosses, else the watch
// from recheck_at. The watch's stamp closes the dip quietly (resolved, uncertain) or starts a fresh run (reopened),
// up to RUN_CAP investigations a dip.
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
import { NO_CONTROLS } from './controls.mjs';
import { finishProposed } from './finish.mjs';
import { dipFigures, notice } from './notices.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { openSessionLog } from './session-log.mjs';
import { requireWatch } from './session-watch.mjs';
import { openSimulator } from './simulator.mjs';
import { measure, triggerRecord } from './trigger.mjs';
import { possibleNows } from './world.mjs';

const HOUR = 3600, DAY = 86400;
// Section 8 decision 5: at most this many investigations a dip (one runCase each, its void restart included).
export const RUN_CAP = 3;
export const ADVANCES = Object.freeze({ '1h': HOUR, '6h': 6 * HOUR });

// The session as its events leave it: the case clock's reading, whether the store is armed, the open dip (null when
// none), how many dips have opened, a trigger written at the current hour whose dip has not opened yet (null when
// none), and the investigation started but not closed (null when none). A dip holds its last investigation and what
// was written after it (`done`), its re-check timer and the re-check's answer, its watch and the watch's stamp, and
// the reason it closes once a notice has said so (`closing`).
export function sessionState(events) {
  const s = { now: events[0].start, armed: true, dip: null, dips: 0, trigger: null, inFlight: null };
  for (const e of events.slice(1)) {
    s.now = e.type === 'clock_advance' ? e.to : e.at;
    const dip = s.dip, after = e.run_id !== undefined && e.run_id === dip?.last?.run_id;
    if (e.type === 'trigger') s.trigger = { at: e.at, record: e.record };
    else if (e.type === 'dip_opened') {
      s.dip = { n: e.dip, opened_at: e.at, record: s.trigger.record, investigations: 0, last: null, recheck: null, rechecked: null, watch: null, stamp: null, closing: null };
      Object.assign(s, { armed: false, dips: e.dip, trigger: null });
    } else if (e.type === 'run_started') {
      Object.assign(dip, { investigations: e.n, rechecked: null, stamp: null });
      s.inFlight = e.run_id;
    }
    else if (e.type === 'run_closed') {
      s.inFlight = null;
      dip.last = { run_id: e.run_id, at: e.at, outcome: e.outcome, status: e.status, effects: e.effects, recheck_at: e.recheck_at, done: [] };
    } else if (e.type === 'notice') {
      if (after) dip.last.done.push(e.template);
      if (e.closes) dip.closing = e.closes;
    } else if (e.type === 'recheck_set') { dip.recheck = { at: e.recheck_at }; if (after) dip.last.done.push(e.type); }
    else if (e.type === 'recheck') Object.assign(dip, { recheck: null, rechecked: { at: e.at, crosses: e.crosses } });
    else if (e.type === 'watch_started') {
      Object.assign(dip, { watch: { from: e.from, due: e.due }, rechecked: null });
      if (after) dip.last.done.push(e.type);
    } else if (e.type === 'watch_stamp') Object.assign(dip, { watch: null, stamp: { from: e.from, fixed: e.fixed, reason: e.reason } });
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

// What a proposal with no effects owes, in order (ticket 27b): no cause is told quietly and watched from the hour its
// run closed; a wait is told quietly and sets its re-check timer.
const OWED = { no_cause: ['no_cause', 'watch_started'], wait: ['wait', 'recheck_set'] };

// Opens session `sessionId` in `dir` on `world`, starting at `start`, one of the world's possible "now"s.
// `investigate({ runId, dip, record, clock, dir, sim, world })` runs one investigation on a run clock over this
// session's, against the session's one simulator (`one-world`; `rebuild` builds the world again with a fix), and
// returns runCase's `{ outcome, result, runs, log }`. `watch` is a session watch (e1/session-watch.mjs); `lockPath` is
// the global batch lock. A session already in `dir` is reopened on its log, which must name the same world, start
// and watch, and finishes any step its log left half done before its clock moves again.
export function openSession({ dir, sessionId, world, start, lockPath, investigate, watch, rebuild }) {
  requireThat(NAME.test(sessionId), `session: bad session id ${sessionId}`);
  requireThat(typeof investigate === 'function', 'session: `investigate` is required');
  requireWatch(watch);
  // One clock until the world's last record (`shared-clock`), so a run late in the session still has its days. It
  // opens before the log, so a bad `start` leaves no header behind.
  const nows = possibleNows(world), days = world.version.future_days;
  const clock = openCaseClock({ world, now: start, horizon: nows.at(-1) + days * DAY });
  const release = once(takeBatchLock(lockPath));
  let log, sim;
  try {
    mkdirSync(join(dir, 'runs'), { recursive: true });
    // The simulator reads the clock only when it writes, so it opens before the log: a world it refuses leaves no header.
    sim = openSimulator({ world, journal: join(dir, 'world.sim.jsonl'), clock: clock.now, rebuild });
    const header = { session_id: sessionId, world_version: world.version.id, world_hash: world.hash, start, run_cap: RUN_CAP, watch: watch.name };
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

    // A re-check or a watch's end is reached at its hour, or at the clock's end if it falls later: a re-check there
    // measures the last hour, and a watch stamped there is told it has too few days (`insufficient_future`).
    const reached = (at, h) => h >= Math.min(at, clock.horizon);
    // Whether something is due at hour `h`: with a dip open, its re-check or the end of its watch; with none, a
    // crossing (only at an hour that can be a case's "now", where a run can start) when armed, a re-arm when not.
    const due = (s, h) => (s.dip ? (s.dip.recheck !== null && reached(s.dip.recheck.at, h)) || (s.dip.watch !== null && reached(s.dip.watch.due, h))
      : s.armed ? canStart.has(h) && measure(world, h).crosses : measure(world, h).rearmed);

    // One investigation of the open dip, from `run_started` (on disk before the run exists) to `run_closed`, which
    // binds each run log's head as the investigation left it into the session's chain. A proposal with no effects
    // needs no approval (section 5 decision 1): it is decided by the fixed rule, verified and closed before
    // `run_closed`, and its watch is the session's, not the run's.
    const investigateDip = async s => {
      const n = s.dip.investigations + 1, runId = `${sessionId}-d${s.dip.n}-i${n}`, run = runClock(clock, days);
      write('run_started', { dip: s.dip.n, run_id: runId, n });
      const out = await investigate({ runId, dip: s.dip.n, record: s.dip.record, clock: run, dir: join(dir, 'runs'), sim, world });
      const proposal = out.result?.status === 'proposed' ? out.result.proposal : null;
      if (proposal?.effects.length === 0) {
        const fields = { calls: out.result.calls, turns: out.result.turns, spent_micros: out.result.spent_micros };
        await finishProposed({ out, sim, clock: run, world, key: null, gapPaise: s.dip.record.gap_paise, controlsFor: () => NO_CONTROLS, fields, watch: false });
      } else if (out.log) openRuns.set(runId, out.log);
      write('run_closed', { dip: s.dip.n, run_id: runId, outcome: out.outcome, status: out.result?.status ?? null,
        effects: proposal ? proposal.effects.length : null, recheck_at: proposal ? proposal.recheck_at : null,
        runs: out.runs.map(r => ({ run_id: r.run_id, status: r.status, head: headOf(r.path) })) });
    };

    // A fresh investigation of the open dip after a re-check that still crosses or a reopened watch, unless the dip
    // has had RUN_CAP already (`cap-is-failure`) or no run can start at this hour (`late-fails`): then the failure
    // notice, and the dip closes `run_cap` or `failed`.
    const fresh = async s => {
      const late = !canStart.has(s.now);
      if (s.dip.investigations < RUN_CAP && !late) return investigateDip(s);
      const reason = late ? 'past_last_now' : 'run_cap';
      tell(s.dip, 'failed', { outcome: null, reason, runs: s.dip.investigations }, late ? 'failed' : 'run_cap');
    };
    const tell = (dip, template, figures, closes = null) => write('notice', { dip: dip.n, run_id: dip.last.run_id,
      ...(closes && { closes }), ...notice(template, { ...dipFigures(dip.record), ...figures }) });

    // Takes the one step the log owes at the hour the clock stands at, and answers whether it took one. Each step
    // is decided from the log alone, so a session killed between two lines takes the same step when reopened.
    const step = async () => {
      const s = state(), dip = s.dip;
      requireThat(s.inFlight === null, `session: investigation ${s.inFlight} was left open`);
      if (!dip) {
        if (s.trigger?.at === s.now) { write('dip_opened', { dip: s.dips + 1 }); return true; }
        if (!due(s, s.now)) return false;
        if (!s.armed) { write('dip_rearmed', {}); return true; }
        const bytes = triggerRecord(world, s.now);
        write('trigger', { record: JSON.parse(bytes), record_sha256: sha256(bytes) });
        return true;
      }
      if (dip.closing) { write('dip_closed', { dip: dip.n, reason: dip.closing }); return true; }
      if (dip.investigations === 0) { await investigateDip(s); return true; }
      const last = dip.last;
      // runCase returns `proposed` only for a scored case. Any other end is the urgent failure notice (the dip, why
      // the investigation couldn't finish, what to check by hand); the dip then closes `failed`.
      if (last.status !== 'proposed') {
        tell(dip, 'failed', { outcome: last.outcome, reason: last.outcome === 'not_admitted' ? last.outcome : last.status }, 'failed');
        return true;
      }
      if (dip.stamp) {
        // Reopened starts a fresh run at once, with no notice of its own; resolved or uncertain closes the dip quietly.
        if (dip.stamp.fixed === 'reopened') await fresh(s);
        else tell(dip, 'watch_closed', { watch_from: dip.stamp.from, fixed: dip.stamp.fixed, reason: dip.stamp.reason }, 'watch');
        return true;
      }
      if (dip.rechecked) {
        // `persist-crosses`: a fresh run only if the trigger still crosses at the re-check; else the watch from recheck_at.
        if (dip.rechecked.crosses) await fresh(s);
        else write('watch_started', { dip: dip.n, run_id: last.run_id, from: dip.rechecked.at, due: watch.dueAt(dip.rechecked.at) });
        return true;
      }
      // A fix (effects) waits for the merchant: ticket 27c.
      const owed = last.effects === 0 && OWED[last.recheck_at === null ? 'no_cause' : 'wait'].find(x => !last.done.includes(x));
      if (owed === 'no_cause') tell(dip, 'no_cause', { watch_from: last.at });
      else if (owed === 'watch_started') write('watch_started', { dip: dip.n, run_id: last.run_id, from: last.at, due: watch.dueAt(last.at) });
      else if (owed === 'wait') tell(dip, 'wait', { recheck_at: last.recheck_at });
      else if (owed === 'recheck_set') write('recheck_set', { dip: dip.n, run_id: last.run_id, recheck_at: last.recheck_at });
      else if (dip.recheck && reached(dip.recheck.at, s.now)) write('recheck', { dip: dip.n, recheck_at: dip.recheck.at, crosses: measure(world, s.now).crosses });
      else if (dip.watch && reached(dip.watch.due, s.now)) {
        const { fixed, reason, windows } = await watch.stamp({ from: dip.watch.from, now: s.now, horizon: clock.horizon, backend: sim.backend, calendar: world.calendar });
        write('watch_stamp', { dip: dip.n, from: dip.watch.from, fixed, reason, windows });
      } else return false;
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
      close: once(() => { try { log.close(); sim.close(); } finally { release(); } }),
    };
  } catch (error) {
    log?.close();
    sim?.close();
    release();
    throw error;
  }
}

function once(fn) {
  let done = false;
  return () => { if (!done) { done = true; fn(); } };
}
