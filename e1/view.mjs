// Ticket 28a (section 8 decisions 9, 11, 12, 14 and 15): the merchant's view of a demo session as a pure function of
// its session log and the run logs that log names, up to a cursor, a session-log seq. The live lab renders the whole
// log as it grows; a public replay renders a finished one at any cursor. Nothing here reads the session's memory,
// the clock or the wall time (decision `logs-only`): what the view shows at cursor k is what the log up to k says.
//
// A run log is read only as far as the session has bound it: to the head `run_closed` names, or to the seq
// `fix_finished` names. Only the live lab (`live: true`, the cursor at the log's end) reads an in-flight
// investigation or a pending fix's additions as they are written. A replay inside an investigation shows no calls,
// since nothing in the session log says how far it had got. No model text reaches progress: it is the toolset's
// own tool names, counts and settled cost, never a reply, an argument or a name the model made up. The proposal's
// own words reach the view only on the approval card (e1/view-card.mjs), labelled as the agent's. Every figure is a
// record's field, as it stands.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { LOOP_CAPS, countCalls } from './loop.mjs';
import { DELIVERY, WHY, dipFigures, inbox } from './notices.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { restartId } from './run.mjs';
import { customerOutbox } from './session-fix.mjs';
import { sessionState } from './session.mjs';
import { baselineOf } from './view-baseline.mjs';
import { cardOf } from './view-card.mjs';
import { TOOLSET } from './tools/index.mjs';

const TOOL_NAMES = new Set(TOOLSET.definitions.map(d => d.name));
// A run's or a fix's end in the merchant's words; a code with no words here is shown with its underscores as spaces.
const ENDED = { proposed: 'it made a proposal', ...Object.fromEntries(Object.entries(WHY).filter(([, text]) => typeof text === 'string')) };
const EXECUTED = { applied: 'applied', partially_applied: 'only partly applied', refused: 'refused before it started', stopped: 'stopped', interrupted: 'interrupted' };
const LANDED = { verified: 'checked and in place', mismatch: 'a mismatch was found' };
export const words = (table, code) => code === null || code === undefined ? 'not run' : table[code] ?? String(code).replaceAll('_', ' ');

// Section 8 decision 15: the labels strip, fixed text, on every screen.
export const STRIP = Object.freeze({
  simulated: 'The merchant, payments, customers, notices and the case clock (the daily rhythm is real GA4 data).',
  built: 'The agent, the trigger, pricing, the executor and the verifier, run against the simulator.',
  planned: 'Razorpay test mode, real notices and an outside merchant.',
  trigger: "Razorpay and WooCommerce don't send revenue-dip alerts; this trigger is CrossSignal's.",
});

// A run log's events as far as `bound` reaches ({ head }, { seq } or both, when the line at seq must hash to head;
// null for the file as it stands), whole lines
// only, since a writer may be mid-line. A missing file, a bound the file does not reach or a broken chain
// is reported, never thrown: the view still renders.
export function runAt(text, bound = null) {
  if (typeof text !== 'string') return { events: [], broken: { seq: 0, reason: 'run log missing' } };
  // The piece after the last newline is '' or a line still being written: either way it is not read.
  let lines = text.split('\n').slice(0, -1);
  if (bound?.seq !== undefined) {
    if (lines.length <= bound.seq) return { events: [], broken: { seq: lines.length, reason: `run log ends before seq ${bound.seq}` } };
    lines = lines.slice(0, bound.seq + 1);
    if (bound.head && sha256(lines.at(-1)) !== bound.head) return { events: [], broken: { seq: bound.seq, reason: 'run log does not match the head the session names' } };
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
function dipState(s, closed, decisionReason) {
  if (s.inFlight) return { state: 'investigating', text: 'Investigating' };
  const dip = s.dip;
  if (!dip) {
    if (!closed) return { state: 'armed', text: 'No dip open: the store is checked every hour' };
    const reason = closed.reason === 'failed' && decisionReason === 'stop_on' ? 'you stopped the fix' : CLOSED[closed.reason] ?? closed.reason;
    const why = `Dip ${closed.dip} closed: ${reason}`;
    return s.armed ? { state: 'armed', text: `${why}; a new dip can open` } : { state: 'closed', text: `${why}; a new dip opens once revenue recovers` };
  }
  const last = dip.last, finished = last?.finished;
  if (dip.closing) return { state: 'closing', text: `Closing: ${CLOSED[dip.closing] ?? dip.closing}` };
  if (last?.expiry != null && !finished) return { state: 'awaiting_decision', text: 'Awaiting your decision', until: last.expiry };
  if (dip.recheck) return { state: 'recheck', text: 'Waiting to look again', until: dip.recheck.at };
  if (dip.watch) return { state: 'watching', text: 'Watching revenue', until: dip.watch.due };
  if (dip.stamp) return { state: 'watched', text: WATCHED[dip.stamp.fixed] ?? `The watch ended: ${dip.stamp.fixed}` };
  if (dip.rechecked) return { state: 'rechecked', text: dip.rechecked.crosses ? 'Looked again: the dip is still there' : 'Looked again: the dip has passed' };
  if (finished) {
    return { state: 'fix_finished', text: finished.approved
      ? `Fix ${words(EXECUTED, finished.execution)}; verification: ${words(LANDED, finished.landed)}` : 'Fix not applied' };
  }
  return { state: 'open', text: last ? 'Investigation finished' : 'Dip opened' };
}

// Every attempt of the investigation `started` began, each read to its binding: the attempts `run_closed` lists (none
// when admission refused it), or, in flight and only live, the first attempt and its restart as their files stand. A
// run in flight may not have written its header yet: no file is nothing to show, not a broken log.
function attemptsOf(view, started, runText, live) {
  const closed = view.findLast(e => e.type === 'run_closed' && e.run_id === started.run_id) ?? null;
  if (closed) {
    const finished = view.findLast(e => e.type === 'fix_finished' && e.run_id === started.run_id);
    return { closed, attempts: closed.runs.map(r => ({ run_id: r.run_id, ...runAt(runText(r.run_id),
      finished?.run.run_id === r.run_id ? { seq: finished.run.seq, head: finished.run.head } : { head: r.head }) })) };
  }
  if (!live) return { closed, attempts: [] };
  return { closed, attempts: [started.run_id, restartId(started.run_id)].map(id => ({ run_id: id, text: runText(id) }))
    .filter(a => typeof a.text === 'string').map(({ run_id, text }) => ({ run_id, ...runAt(text) })) };
}

// The open dip's last investigation, or the one in flight: its last attempt's calls, by the toolset's names only, and
// whether each ran; calls used and left; and the settled cost of every attempt.
function progressOf(view, s, runText, live) {
  const started = view.findLast(e => e.type === 'run_started');
  if (!started || (!s.inFlight && started.dip !== s.dip?.n)) return null;
  const { closed, attempts } = attemptsOf(view, started, runText, live);
  const last = attempts.at(-1) ?? { run_id: null, events: [], broken: null };
  const ran = new Map(last.events.filter(e => e.type === 'call_outcome').map(e => [e.intent, e.ran]));
  const used = countCalls(last.events);
  return {
    dip: started.dip, run_id: last.run_id, attempts: attempts.length, in_flight: !closed,
    broken: attempts.find(a => a.broken)?.broken ?? null,
    tools: last.events.filter(e => e.type === 'call_intent')
      .map(e => ({ tool: TOOL_NAMES.has(e.tool) ? e.tool : 'unknown tool', ran: ran.get(e.seq) ?? null })),
    calls: used, calls_left: Math.max(0, LOOP_CAPS.calls - used),
    cost_micros: attempts.flatMap(a => a.events).filter(e => e.type === 'send_outcome').reduce((sum, e) => sum + (e.settled_micros ?? 0), 0),
    ended: closed && words(ENDED, closed.outcome === 'not_admitted' ? closed.outcome : closed.status),
  };
}

// The lines of the open dip's last investigation that the card reads: its last attempt, as far as `run_closed` binds it.
function proposingRun(view, s, runText) {
  const started = s.dip?.last && view.findLast(e => e.type === 'run_started' && e.run_id === s.dip.last.run_id);
  const last = started && attemptsOf(view, started, runText, false).attempts.at(-1);
  return last ? { events: last.events, broken: last.broken } : { events: [], broken: null };
}

// What a run log's own lines say about its fix: the decision, a row per operation and its outcome, stops and resumes,
// and the stamp. Shared by the session's execution pane and a batch run's replay (e1/view-run.mjs).
export function fixRecord(events) {
  const outcomes = new Map(events.filter(e => e.type === 'op_outcome').map(e => [e.intent, e]));
  return {
    decision: events.find(e => e.type === 'decision'),
    stamp: events.findLast(e => e.type === 'stamp'),
    closed: events.at(-1)?.type === 'closed',
    rows: events.filter(e => e.type === 'op_intent').map(e => {
      const result = outcomes.get(e.seq);
      return { seq: e.seq, op: e.op, order_id: e.order_id ?? null, amount_paise: e.amount_paise ?? null,
        outcome: result?.error?.code === 'not_sent' ? 'not_sent' : result?.outcome ?? null };
    }),
    activity: events.filter(e => e.type === 'stop' || e.type === 'resume').map(e => ({ seq: e.seq, type: e.type, by: e.by ?? null })),
    split_by_stop: events.findLast(e => e.type === 'verification')?.split_by_stop ?? [],
  };
}

// A live suffix must extend the bound price.
function executionOf(view, proposed, runText, live, card) {
  const ref = proposed?.runs.at(-1);
  if (!ref) return null;
  const { run_id, dip } = proposed;
  const finished = view.findLast(e => e.type === 'fix_finished' && e.run_id === run_id);
  const text = runText(ref.run_id);
  const bound = finished?.run ?? { head: ref.head };
  const prefix = runAt(text, bound);
  const { events, broken } = live && proposed.expiry != null && !finished && !prefix.broken ? runAt(text) : prefix;
  const { decision, stamp, closed, rows, activity, split_by_stop } = fixRecord(events);
  const watch = view.findLast(e => e.type === 'watch_started' && e.run_id === run_id);
  const watched = watch && view.findLast(e => e.type === 'watch_stamp' && e.dip === dip && e.seq > watch.seq && e.from === watch.from);
  return {
    run_id, fix: proposed.expiry != null, broken,
    can_stop: live && !finished && !broken && !closed && !stamp && card?.run_id === run_id &&
      (!decision ? card.decidable : decision.approved && !activity.some(e => e.type === 'stop')),
    decision_reason: decision?.reason ?? null,
    rows, activity,
    finished: Boolean(finished || closed),
    stamp: stamp && { landed: stamp.landed, realised: stamp.realised, fixed: watched?.fixed ?? stamp.fixed,
      watching: Boolean(watch && !watched), reason: watched?.reason ?? null, split_by_stop },
  };
}

// The merchant's view of `events` (a session log's events, header first) at `cursor`, clamped to the header.
// `runText(runId)` returns a run log's text, or null when there is none. `live` is the lab's view at the log's end,
// the only one that reads a run in flight. `wall`, the lab's real time as text, is shown beside the case clock and
// never enters a replay (decision `wall-beside`).
export function sessionView({ events, runText, cursor = Infinity, live = false, wall = null }) {
  requireThat(events[0]?.type === 'header', 'view: a session log starts with its header');
  const view = events.filter(e => e.seq <= Math.max(cursor, 0));
  const s = sessionState(view), header = view[0];
  const closed = view.findLast(e => e.type === 'dip_closed') ?? null;
  const record = s.dip?.record ?? null;
  const current = live && view.length === events.length;
  const card = cardOf({ view, dip: s.dip, now: s.now, run: proposingRun(view, s, runText),
    baseline: (runId, priced) => baselineOf({ view, runId, priced, read: (id, head) => runAt(runText(id), { head }) }) });
  const proposals = view.filter(e => e.type === 'run_closed' && e.dip === s.dips && e.status === 'proposed');
  const execution = executionOf(view, proposals.at(-1), runText, current, card);
  // Keep the completed watch visible when its new investigation has proposed but has no stamp yet.
  const previous = execution && !execution.stamp && proposals.at(-2);
  let outbox;
  try {
    outbox = { items: customerOutbox(view, id => runText(id) ?? ''), error: null };
  } catch (error) {
    outbox = { items: [], error: String(error?.message ?? error) };
  }
  return {
    session_id: header.session_id, cursor: view.at(-1).seq, last: events.at(-1).seq,
    strip: STRIP, delivery: DELIVERY,
    clock: { case_at: s.now, wall },
    dip: s.dip ? { n: s.dip.n, investigations: s.dip.investigations, figures: dipFigures(record),
      gap_paise: record.gap_paise, threshold_pct: record.threshold_pct, ...dipState(s, closed) }
      : { n: null, ...dipState(s, closed, execution?.decision_reason) },
    progress: progressOf(view, s, runText, current),
    card,
    execution,
    previous_stamp: previous ? executionOf(view, previous, runText, false, null)?.stamp ?? null : null,
    inbox: inbox(view),
    outbox,
  };
}
