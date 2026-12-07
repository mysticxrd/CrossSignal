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
// none), how many dips have opened, and the investigation started but not closed (null when none).
export function sessionState(events) {
  const s = { now: events[0].start, armed: true, dip: null, dips: 0, inFlight: null };
  let record = null;
  for (const e of events.slice(1)) {
    s.now = e.type === 'clock_advance' ? e.to : e.at;
    if (e.type === 'trigger') record = e.record;
    else if (e.type === 'dip_opened') Object.assign(s, { armed: false, dips: e.dip, dip: { n: e.dip, opened_at: e.at, record, investigations: 0, last: null } });
    else if (e.type === 'run_started') { s.dip.investigations = e.n; s.inFlight = e.run_id; }
    else if (e.type === 'run_closed') { s.inFlight = null; s.dip.last = { run_id: e.run_id, outcome: e.outcome, status: e.status }; }
    else if (e.type === 'dip_closed') s.dip = null;
    else if (e.type === 'dip_rearmed') s.armed = true;
  }
  return s;
}

const headOf = path => verifyChain(readFileSync(path, 'utf8')).head;

// Opens session `sessionId` in `dir` on `world`, starting at `start` (one of the world's possible "now"s; the
// trigger is checked from the next hour). `investigate({ runId, dip, record, clock, dir })` runs one investigation
// on this session's clock and returns runCase's `{ outcome, result, runs }`; `lockPath` is the global batch lock.
// A session already in `dir` is reopened on its log, which must name the same world and start.
export function openSession({ dir, sessionId, world, start, lockPath, investigate }) {
  requireThat(NAME.test(sessionId), `session: bad session id ${sessionId}`);
  requireThat(typeof investigate === 'function', 'session: `investigate` is required');
  const release = takeBatchLock(lockPath);
  let log;
  try {
    mkdirSync(join(dir, 'runs'), { recursive: true });
    const header = { session_id: sessionId, world_version: world.version.id, world_hash: world.hash, start, run_cap: RUN_CAP };
    const opened = openSessionLog(join(dir, 'session.jsonl'), header);
    log = opened.log;
    // One clock until the world's last record (`shared-clock`), so a run late in the session still has its days.
    const nows = possibleNows(world);
    const events = opened.events, clock = openCaseClock({ world, now: start, horizon: nows.at(-1) + world.version.future_days * DAY });
    const state = () => sessionState(events);
    const behind = state().now - start;
    if (behind > 0) clock.advance(behind);
    const canStart = new Set(nows);
    const write = (type, fields) => { const event = log.append(type, { at: clock.now(), ...fields }); events.push(event); return event; };

    // Whether something is due at hour `h` with no dip open: a crossing (only at an hour that can be a case's "now",
    // where a run can start) when armed, a re-arm when not.
    const due = (s, h) => s.dip === null && (s.armed ? canStart.has(h) && measure(world, h).crosses : measure(world, h).rearmed);

    // Section 8: the urgent failure notice (the dip, why the investigation couldn't finish, what to check by hand),
    // then the dip closes `failed`.
    const fail = (s, runId, reason) => {
      write('notice', { dip: s.dip.n, run_id: runId, ...notice('failed', { ...dipFigures(s.dip.record), reason }) });
      write('dip_closed', { dip: s.dip.n, reason: 'failed' });
    };

    // One investigation of the open dip, from `run_started` (on disk before the run exists) to `run_closed`, which
    // binds each run log's head as the investigation left it into the session's chain.
    const investigateDip = async s => {
      const n = s.dip.investigations + 1, runId = `${sessionId}-d${s.dip.n}-i${n}`;
      write('run_started', { dip: s.dip.n, run_id: runId, n });
      const out = await investigate({ runId, dip: s.dip.n, record: s.dip.record, clock, dir: join(dir, 'runs') });
      const status = out.result?.status ?? null;
      write('run_closed', { dip: s.dip.n, run_id: runId, outcome: out.outcome, status,
        runs: out.runs.map(r => ({ run_id: r.run_id, status: r.status, head: headOf(r.path) })) });
      // runCase returns `proposed` only for a scored case. 27b and 27c take a proposal further; until then a proposed
      // run leaves its dip open.
      if (status !== 'proposed') fail(s, runId, out.outcome === 'scored' ? status : out.outcome);
    };

    // Acts on the hour the clock stands at.
    const settle = async () => {
      const s = state();
      if (!due(s, s.now)) return;
      if (!s.armed) { write('dip_rearmed', {}); return; }
      const bytes = triggerRecord(world, s.now);
      write('trigger', { record: JSON.parse(bytes), record_sha256: sha256(bytes) });
      write('dip_opened', { dip: s.dips + 1 });
      await investigateDip(state());
      if (state().dip === null) await settle();
    };

    return {
      events: () => [...events],
      state,
      now: () => clock.now(),
      // Moves the case clock `by` ('1h', '6h' or 'next_event'), stopping at the first hour where something is due,
      // then acts on it. Returns the `clock_advance` line. Refused, with nothing written: an investigation left open
      // (a crash; ticket 27d settles it), a clock at its end, or 'next_event' with nothing due before the end.
      async advance(by) {
        requireThat(Object.hasOwn(ADVANCES, by) || by === 'next_event', `session: advance by 1h, 6h or next_event, not ${by}`);
        const s = state();
        requireThat(s.inFlight === null, `session: investigation ${s.inFlight} was left open`);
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
      close() { if (!log.closed) { log.close(); release(); } },
    };
  } catch (error) {
    log?.close();
    release();
    throw error;
  }
}
