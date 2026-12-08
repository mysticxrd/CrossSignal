// Ticket 27a (section 8 decisions 5, 6, 9 and 10): a demo session, the merchant's side of the trigger. One case
// clock for the whole session (decision `shared-clock`): it moves only by `advance` (1 h, 6 h or to the next event)
// and by a run's own `wait`, never with wall time. Timers can stop it between hours. At each store hour, an armed
// store with no open dip opens one when the trailing 24 h crosses (its trigger record goes into the session log) and
// an investigation starts at once; crossings inside an open dip do nothing; once a dip has closed, the store re-arms
// when the trailing 24 h is back within the re-arm margin. An advance stops at the first hour where one of these is
// due (`stop-at-event`), so every line carries its actual case-clock time.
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
import { fixedRule, pricedProposal } from './approval.mjs';
import { NAME, takeBatchLock } from './batch.mjs';
import { openCaseClock } from './clock.mjs';
import { NO_CONTROLS } from './controls.mjs';
import { finishProposed } from './finish.mjs';
import { dipFigures, notice } from './notices.mjs';
import { POLICY } from './policy.mjs';
import { closeNotRun, sha256 } from './run-log.mjs';
import { customerOutbox, readPricedFix, readRun } from './session-fix.mjs';
import { openSessionLog } from './session-log.mjs';
import { runBaseline } from './session-baseline.mjs';
import { recoverFix, recoverInvestigation, recoveredExecution } from './session-recover.mjs';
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
      dip.last = { run_id: e.run_id, at: e.at, outcome: e.outcome, status: e.status, effects: e.effects, recheck_at: e.recheck_at, expiry: e.expiry ?? null, runs: e.runs, finished: null, done: [] };
    } else if (e.type === 'fix_finished') dip.last.finished = e;
    else if (e.type === 'baseline') { if (after) dip.last.done.push(e.type); }
    else if (e.type === 'notice') {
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

const fieldsOf = ({ calls, turns, spent_micros }) => ({ calls, turns, spent_micros });
const pendingFix = last => last?.expiry != null && !last.finished;
const warningAt = last => last.expiry - POLICY.deadline_soon_s;
const owesWarning = last => warningAt(last) >= last.at && !last.done.includes('expiry_soon');

// The clock an investigation runs on: the session's, so a run's `wait` moves the session, but ending where a case's
// clock would, `future_days` after the run starts (or at the session's end, if sooner), so a session run waits no
// longer than an eval run and its wait tool states the same hours left.
function runClock(clock, days, startedAt) {
  const horizon = Math.min(clock.horizon, startedAt + days * DAY);
  return Object.freeze({ horizon, now: clock.now, advance(seconds) {
    requireThat(clock.now() + seconds <= horizon, `case clock: ${clock.now()} + ${seconds} s is past the run's horizon ${horizon}`);
    return clock.advance(seconds);
  } });
}

// What a proposal with no effects owes, in order (ticket 27b): no cause is told quietly and watched from the hour its
// run closed; a wait is told quietly and sets its re-check timer.
const OWED = { no_cause: ['no_cause', 'watch_started'], wait: ['wait', 'recheck_set'] };

// Opens session `sessionId` in `dir` on `world`, starting at `start`, one of the world's possible "now"s.
// `investigate({ runId, dip, record, clock, dir, sim, world, restart })` runs one investigation on a run clock over this
// session's, against the session's one simulator (`one-world`; `rebuild` builds the world again with a fix), and
// returns runCase's `{ outcome, result, runs, log }`. `claimed` reads that investigator's durable claims. `watch` is a session watch (e1/session-watch.mjs); `lockPath` is
// the global batch lock. `baseline`, a port of the same shape on the checklist policy, runs beside each fix proposal
// (ticket 28f); without it there is none. A session already in `dir` is reopened on its log, which must name the same
// world, start and watch, and finishes any step its log left half done before its clock moves again.
export function openSession({ dir, sessionId, world, start, lockPath, investigate, watch, rebuild, claimed = investigate?.claimed, controlsFor = () => NO_CONTROLS, baseline = null }) {
  requireThat(NAME.test(sessionId), `session: bad session id ${sessionId}`);
  requireThat(typeof investigate === 'function', 'session: `investigate` is required');
  requireThat(baseline === null || (typeof baseline === 'function' && typeof baseline.claimed === 'function'),
    'session: `baseline` is an investigate port with its `claimed`, or null');
  requireWatch(watch);
  // One clock until the world's last record (`shared-clock`), so a run late in the session still has its days. It
  // opens before the log, so a bad `start` leaves no header behind.
  const nows = possibleNows(world), days = world.version.future_days;
  const clock = openCaseClock({ world, now: start, horizon: nows.at(-1) + days * DAY });
  const release = once(takeBatchLock(lockPath));
  let log, sim;
  try {
    const runsDir = join(dir, 'runs');
    mkdirSync(runsDir, { recursive: true });
    // The simulator reads the clock only when it writes, so it opens before the log: a world it refuses leaves no header.
    sim = openSimulator({ world, journal: join(dir, 'world.sim.jsonl'), clock: clock.now, rebuild });
    const header = { session_id: sessionId, world_version: world.version.id, world_hash: world.hash, start, run_cap: RUN_CAP, watch: watch.name };
    const opened = openSessionLog(join(dir, 'session.jsonl'), header);
    log = opened.log;
    const events = opened.events;
    const state = () => sessionState(events);
    let recovering = state().inFlight;
    const behind = state().now - start;
    if (behind > 0) clock.advance(behind);
    const canStart = new Set(nows);
    const openRuns = new Map();
    const write = (type, fields) => { const event = log.append(type, { at: clock.now(), ...fields }); events.push(event); return event; };

    // A re-check or a watch's end is reached at its hour, or at the clock's end if it falls later: a re-check there
    // measures the last hour, and a watch stamped there is told it has too few days (`insufficient_future`).
    const reached = (at, h) => h >= Math.min(at, clock.horizon);
    const hourOffset = nows[0] % HOUR;
    const idleDue = (s, h) => h % HOUR === hourOffset && (s.armed ? canStart.has(h) && measure(world, h).crosses : measure(world, h).rearmed);
    const deadline = ({ last, recheck, watch }) => {
      if (pendingFix(last)) return Math.min(last.expiry, owesWarning(last) ? warningAt(last) : Infinity, clock.horizon);
      return Math.min(recheck?.at ?? Infinity, watch?.due ?? Infinity, clock.horizon);
    };

    // One investigation of the open dip, from `run_started` (on disk before the run exists) to `run_closed`, which
    // binds each run log's head as the investigation left it into the session's chain. A proposal with no effects
    // needs no approval (section 5 decision 1): it is decided by the fixed rule, verified and closed before
    // `run_closed`, and its watch is the session's, not the run's.
    const investigateDip = async s => {
      const n = s.dip.investigations + 1, runId = s.inFlight ?? `${sessionId}-d${s.dip.n}-i${n}`;
      if (!s.inFlight) write('run_started', { dip: s.dip.n, run_id: runId, n });
      const saved = s.inFlight ? recoverInvestigation({ dir: runsDir, runId, claimed, clock }) : null;
      const run = runClock(clock, days, s.now);
      const out = saved && !saved.start ? saved
        : await investigate({ runId, dip: s.dip.n, record: s.dip.record, clock: run, dir: runsDir, sim, world, restart: saved?.restart });
      const proposal = out.result?.status === 'proposed' ? out.result.proposal : null;
      let expiry = saved?.expiry ?? null, status = out.result?.status ?? null;
      if (proposal?.effects.length === 0 && out.log) {
        const prepared = saved?.log ? readPricedFix(out.log.path) : null;
        await finishProposed({ out, sim, clock: run, world, gapPaise: s.dip.record.gap_paise,
          prepared, by: prepared && fixedRule(prepared.priced), controlsFor: () => NO_CONTROLS, fields: fieldsOf(out.result), watch: false });
      } else if (proposal?.effects.length && out.log && expiry === null) {
        try {
          const priced = await pricedProposal(proposal, { backend: sim.backend, gapPaise: s.dip.record.gap_paise });
          out.log.append('priced_proposal', priced);
          expiry = priced.expiry;
        } catch (error) {
          if (out.log.closed) throw error;
          closeNotRun(out.log, 'harness_error', fieldsOf(out.result));
          status = 'harness_error';
        }
      }
      if (out.log && !out.log.closed) openRuns.set(runId, out);
      write('run_closed', { dip: s.dip.n, run_id: runId, outcome: out.outcome, status,
        ...(expiry !== null && { expiry }), effects: proposal ? proposal.effects.length : null, recheck_at: proposal ? proposal.recheck_at : null,
        runs: [...(saved?.start ? saved.runs : []), ...out.runs]
          .map(r => ({ run_id: r.run_id, status: r.path === out.log?.path ? status : r.status, head: readRun(r.path).head })) });
    };

    // A fresh investigation of the open dip after a re-check that still crosses or a reopened watch, unless the dip
    // has had RUN_CAP already (`cap-is-failure`) or no run can start at this hour (`late-fails`): then the failure
    // notice, and the dip closes `run_cap` or `failed`.
    const fresh = async s => {
      const late = s.now > nows.at(-1);
      if (s.dip.investigations < RUN_CAP && !late) return investigateDip(s);
      const reason = late ? 'past_last_now' : 'run_cap';
      tell(s.dip, 'failed', { outcome: null, reason, runs: s.dip.investigations }, late ? 'failed' : 'run_cap');
    };
    const tell = (dip, template, figures, closes = null) => write('notice', { dip: dip.n, run_id: dip.last.run_id,
      ...(closes && { closes }), ...notice(template, { ...dipFigures(dip.record), ...figures }) });

    const pendingRun = last => {
      const out = openRuns.get(last.run_id);
      requireThat(out, `session: pending run ${last.run_id} needs to be reopened`);
      return out;
    };
    const finishFix = async (dip, by) => {
      const last = dip.last, out = pendingRun(last), prepared = readPricedFix(out.log.path);
      const execution = await finishProposed({ out, sim, clock, world, prepared, by, controlsFor, fields: fieldsOf(out.result), watch: false })
        .catch(error => {
          const end = readRun(out.log.path).events.at(-1);
          if (end?.type !== 'closed' || end.status !== 'crashed') throw error;
          return { status: 'interrupted' };
        });
      openRuns.delete(last.run_id);
      return recordFix(dip, readRun(out.log.path), execution?.status ?? null);
    };
    const recordFix = (dip, { events: run, head }, execution) => {
      const decision = run.find(e => e.type === 'decision'), closed = run.at(-1);
      const provenance = decision?.approval?.provenance ?? decision?.provenance ?? 'code';
      return write('fix_finished', { dip: dip.n, run_id: dip.last.run_id, approved: decision?.approved ?? false,
        provenance, reason: provenance === 'code' ? decision?.reason ?? 'fix_check_failed' : null,
        execution, landed: run.at(-2).landed,
        run: { run_id: run[0].run_id, seq: closed.seq, status: closed.status, head } });
    };

    const stepFix = async (dip, now) => {
      const last = dip.last, { expiry, done, finished } = last;
      if (pendingFix(last)) {
        // The checklist baseline comes first, at the second the fix was priced, so its notice and card can show it.
        if (baseline && !done.includes('baseline') && !done.includes('proposal_ready')) {
          write('baseline', { dip: dip.n, run_id: last.run_id,
            baseline: await runBaseline({ baseline, runId: last.run_id, dip: dip.n, record: dip.record, clock: runClock(clock, 0, now), dir: runsDir, sim, world }) });
        } else if (now >= expiry || now === clock.horizon) {
          await finishFix(dip, { approved: false, provenance: 'code', reason: now >= expiry ? 'expired' : 'clock_ended' });
        } else if (!done.includes('proposal_ready')) {
          const { priced, priced_hash } = readPricedFix(pendingRun(last).log.path);
          tell(dip, 'proposal_ready', { priced, priced_hash });
        } else if (owesWarning(last) && now >= warningAt(last)) tell(dip, 'expiry_soon', { expiry });
        else return false;
      } else if (!finished.approved) {
        if (finished.provenance === 'person') write('dip_closed', { dip: dip.n, reason: 'rejected' });
        else if (finished.reason === 'expired') tell(dip, 'expired', { expiry }, 'expired');
        else tell(dip, 'failed', { outcome: last.outcome, reason: finished.reason }, 'failed');
      } else if ((finished.execution !== 'applied' || finished.landed !== 'verified') && !done.includes('unlanded')) {
        tell(dip, 'unlanded', { execution: finished.execution, landed: finished.landed });
      } else if (!done.includes('watch_started')) {
        write('watch_started', { dip: dip.n, run_id: last.run_id, from: finished.at, due: watch.dueAt(finished.at) });
      } else return false;
      return true;
    };

    // Takes one due step at the current case-clock time and reports whether it did any work.
    const step = async () => {
      const s = state(), dip = s.dip;
      if (s.inFlight) {
        requireThat(s.inFlight === recovering, `session: investigation ${s.inFlight} was left open`);
        recovering = null;
        await investigateDip(s);
        return true;
      }
      if (!dip) {
        if (s.trigger?.at === s.now) { write('dip_opened', { dip: s.dips + 1 }); return true; }
        if (!idleDue(s, s.now)) return false;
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
      if (last.expiry !== null && await stepFix(dip, s.now)) return true;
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

    const openedDip = state().dip;
    if (pendingFix(openedDip?.last)) {
      const { out, finished } = recoverFix(runsDir, openedDip.last);
      if (out) openRuns.set(openedDip.last.run_id, out);
      else recordFix(openedDip, finished, recoveredExecution(finished.events));
    }

    let busy = false, closed = false;
    const exclusive = action => async (...args) => {
      requireThat(!busy && !closed, 'session: another action is in progress or the session is closed');
      busy = true;
      try { return await action(...args); } finally { busy = false; }
    };
    return {
      events: () => [...events],
      state,
      now: () => clock.now(),
      // The open log of a proposed run, or undefined.
      runLog: runId => openRuns.get(runId)?.log,
      customerOutbox: cursor => customerOutbox(events, id => readFileSync(join(runsDir, `${id}.jsonl`), 'utf8'), cursor),
      // A decision names the investigation and the exact figures shown in its notice. The caller supplies the
      // escalations the merchant explicitly confirmed, and only the session clock can expire the proposal.
      decideFix: exclusive(async ({ runId, pricedHash, approved, approver, confirmed = [], reason = null }) => {
        const { dip } = state(), last = dip?.last;
        requireThat(pendingFix(last) && last.run_id === runId && last.done.includes('proposal_ready'), 'session: fix is no longer awaiting a decision');
        requireThat(typeof approved === 'boolean' && typeof approver === 'string' && approver.trim()
          && Array.isArray(confirmed) && confirmed.every(x => typeof x === 'string') && (reason === null || typeof reason === 'string'), 'session: invalid merchant decision');
        requireThat(readPricedFix(pendingRun(last).log.path).priced_hash === pricedHash, 'session: priced proposal changed');
        const finished = await finishFix(dip, { approved, approver, confirmed, reason, provenance: 'person' });
        await settle();
        return finished;
      }),
      // Moves the case clock `by` ('1h', '6h' or 'next_event'), stopping at the first due event,
      // then acts on it, and returns the `clock_advance` line. When the hour the clock stands at still owes a step (the
      // session's first hour, or a step a killed session left half done), that step is taken instead and the clock
      // stays: the answer is null. A reopened process settles an interrupted investigation before moving the clock.
      // An advance with nothing due is refused at the clock's end, or when a caller asks for the next event.
      advance: exclusive(async by => {
        requireThat(Object.hasOwn(ADVANCES, by) || by === 'next_event', `session: advance by 1h, 6h or next_event, not ${by}`);
        if (await settle()) return null;
        const s = state();
        const limit = Math.min(by === 'next_event' ? clock.horizon : s.now + ADVANCES[by], clock.horizon);
        requireThat(limit > s.now, `session: the case clock ended at ${clock.horizon}`);
        let next = Infinity;
        if (s.dip) {
          if (pendingFix(s.dip.last) || s.dip.recheck || s.dip.watch) next = deadline(s.dip);
        } else {
          for (let h = s.now - (s.now - hourOffset) % HOUR + HOUR; h <= limit; h += HOUR) {
            if (idleDue(s, h)) { next = h; break; }
          }
        }
        requireThat(by !== 'next_event' || next <= limit, 'session: nothing is due before the end of the case clock');
        const to = Math.min(next, limit);
        const line = write('clock_advance', { at: s.now, to, by });
        clock.advance(to - s.now);
        await settle();
        return line;
      }),
      // A pending proposal keeps its writer until the decision or process exit.
      close() {
        if (closed) return;
        requireThat(!busy, 'session: an action is in progress');
        closed = true;
        try { log.close(); } finally { try { sim.close(); } finally { release(); } }
      },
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
