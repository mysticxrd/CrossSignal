// Ticket 28a (section 8 decisions 9, 11, 12, 14 and 15): the merchant's view of a demo session as a pure function of
// its session log and the run logs that log names, up to a cursor, a session-log seq. The live lab renders the whole
// log as it grows; a public replay renders a finished one at any cursor. Nothing here reads the session's memory,
// the clock or the wall time (decision `logs-only`): what the view shows at cursor k is what the log up to k says.
//
// A run log is read only as far as the session has bound it: to the head `run_closed` names, or to the seq
// `fix_finished` names. A run in flight at the cursor is the one exception, read as its file stands, which is how
// the lab shows progress while a run goes on. No model text is ever read here: progress is tool names, counts and
// settled cost, never a reply, an argument or a proposal's words. Every figure is a record's field, as it stands.
import { LOOP_CAPS, countCalls } from './loop.mjs';
import { DELIVERY, dipFigures, inbox } from './notices.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { customerOutbox } from './session-fix.mjs';
import { restartId } from './run.mjs';
import { sessionState } from './session.mjs';

// Section 8 decision 15: the labels strip, fixed text, on every screen.
export const STRIP = Object.freeze({
  simulated: 'The merchant, payments, customers, notices and the case clock (the daily rhythm is real GA4 data).',
  built: 'The agent, the trigger, pricing, the executor and the verifier, run against the simulator.',
  planned: 'Razorpay test mode, real notices and an outside merchant.',
  trigger: "Razorpay and WooCommerce don't send revenue-dip alerts; this trigger is CrossSignal's.",
});

// A run log's events as far as `bound` reaches ({ head } or { seq }; null for the file as it stands), whole lines
// only, since a writer may be mid-line. A missing file, a bound the file does not reach or a broken chain
// is reported, never thrown: the view still renders.
export function runAt(text, bound = null) {
  if (typeof text !== 'string') return { events: [], broken: { seq: 0, reason: 'run log missing' } };
  // The piece after the last newline is '' or a line still being written: either way it is not read.
  let lines = text.split('\n').slice(0, -1);
  if (bound?.seq !== undefined) {
    if (lines.length <= bound.seq) return { events: [], broken: { seq: lines.length, reason: `run log ends before seq ${bound.seq}` } };
    lines = lines.slice(0, bound.seq + 1);
  } else if (bound?.head) {
    const at = lines.findIndex(line => sha256(line) === bound.head);
    if (at < 0) return { events: [], broken: { seq: lines.length, reason: 'run log does not reach the head the session names' } };
    lines = lines.slice(0, at + 1);
  }
  const chain = verifyChain(lines.length ? `${lines.join('\n')}\n` : '');
  return chain.ok ? { events: chain.events, broken: null } : { events: [], broken: chain.error };
}

// Why a dip closed (session `dip_closed.reason`), in the merchant's words.
export const CLOSED = Object.freeze({
  watch: 'the watch ended', rejected: 'you rejected the fix', expired: 'the proposal expired',
  failed: "the investigation couldn't finish", run_cap: 'it reached its limit of investigations',
});

// What a watch stamp found (session `watch_stamp.fixed`).
const WATCHED = { resolved: 'Revenue is back to its usual level', uncertain: "The watch couldn't tell whether revenue is back", reopened: 'Revenue is still down: investigating again' };

// The dip's state in the merchant's words, from the session state at the cursor.
function dipState(s, closed) {
  if (s.inFlight) return { state: 'investigating', text: 'Investigating' };
  const dip = s.dip;
  if (!dip) {
    if (!closed) return { state: 'armed', text: 'No dip open: the store is checked every hour' };
    const why = `Dip ${closed.dip} closed: ${CLOSED[closed.reason] ?? closed.reason}`;
    return s.armed ? { state: 'armed', text: `${why}; a new dip can open` } : { state: 'closed', text: `${why}; a new dip opens once revenue recovers` };
  }
  const last = dip.last, finished = last?.finished;
  if (dip.closing) return { state: 'closing', text: `Closing: ${CLOSED[dip.closing] ?? dip.closing}` };
  if (last?.expiry != null && !finished) return { state: 'awaiting_decision', text: 'Awaiting your decision', until: last.expiry };
  if (dip.recheck) return { state: 'recheck', text: 'Waiting to look again', until: dip.recheck.at };
  if (dip.watch) return { state: 'watching', text: 'Watching revenue', until: dip.watch.due };
  if (dip.stamp) return { state: 'watched', text: WATCHED[dip.stamp.fixed] ?? `The watch ended: ${dip.stamp.fixed}` };
  if (dip.rechecked) return { state: 'rechecked', text: dip.rechecked.crosses ? 'Looked again: the dip is still there' : 'Looked again: the dip has passed' };
  if (finished) return { state: 'fix_finished', text: finished.approved ? `Fix ${finished.execution ?? 'not run'}, verification: ${finished.landed ?? 'none'}` : 'Fix not applied' };
  return { state: 'open', text: last ? 'Investigation finished' : 'Dip opened' };
}

// The run whose progress the view shows: the one in flight, else the open dip's last run, read to its binding.
function progressOf(view, s, runText) {
  const started = view.findLast(e => e.type === 'run_started');
  if (!started || (!s.inFlight && started.dip !== s.dip?.n)) return null;
  const closed = view.findLast(e => e.type === 'run_closed' && e.run_id === started.run_id);
  const finished = view.findLast(e => e.type === 'fix_finished' && e.run_id === started.run_id);
  let runId, read;
  if (!closed) {
    const restart = runText(restartId(started.run_id));
    runId = typeof restart === 'string' ? restartId(started.run_id) : started.run_id;
    // A run in flight may not have written its header yet: nothing to show, rather than a broken log.
    const text = typeof restart === 'string' ? restart : runText(runId);
    read = text === null ? { events: [], broken: null } : runAt(text);
  } else {
    const last = closed.runs.at(-1);
    runId = last.run_id;
    read = finished && finished.run.run_id === runId ? runAt(runText(runId), { seq: finished.run.seq }) : runAt(runText(runId), { head: last.head });
  }
  const { events, broken } = read;
  const used = countCalls(events);
  return {
    dip: started.dip, run_id: runId, in_flight: !closed, broken,
    tools: events.filter(e => e.type === 'call_intent').map(e => e.tool),
    calls: used, calls_left: Math.max(0, LOOP_CAPS.calls - used),
    cost_micros: events.filter(e => e.type === 'send_outcome').reduce((sum, e) => sum + (e.settled_micros ?? 0), 0),
    status: closed ? closed.status : null,
  };
}

// The merchant's view of `events` (a session log's events, header first) at `cursor`. `runText(runId)` returns a run
// log's text, or null when there is none. `wall`, the lab's real time as text, is shown beside the case clock and
// never enters a replay (decision `wall-beside`).
export function sessionView({ events, runText, cursor = Infinity, wall = null }) {
  const view = events.filter(e => e.seq <= cursor);
  const s = sessionState(view), header = view[0];
  const closed = view.findLast(e => e.type === 'dip_closed') ?? null;
  const record = s.dip?.record ?? null;
  let outbox;
  try {
    outbox = { items: customerOutbox(view, id => runText(id) ?? '', cursor), error: null };
  } catch (error) {
    outbox = { items: [], error: String(error?.message ?? error) };
  }
  return {
    session_id: header.session_id, cursor: view.at(-1).seq, last: events.at(-1).seq,
    strip: STRIP, delivery: DELIVERY,
    clock: { case_at: s.now, wall },
    dip: s.dip ? { n: s.dip.n, investigations: s.dip.investigations, figures: dipFigures(record),
      gap_paise: record.gap_paise, threshold_pct: record.threshold_pct, ...dipState(s, closed) }
      : { n: null, ...dipState(s, closed) },
    progress: progressOf(view, s, runText),
    inbox: inbox(view, cursor),
    outbox,
  };
}
