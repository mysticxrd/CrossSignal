// Ticket 30a (30-route-design, the run view): a batch run's replay, a pure function of one run log's events (masked by
// the export, ticket 29) and, when the batch has been graded, its results file (ticket 31b). It is the evaluator's
// record, not the merchant's screens (the owner's `run-replays`): every turn as the log holds it, the model's reasoning
// and the agent's words each under their own label, failed sends and failed tools said plainly, the price code put on
// the proposal, the fixed-rule decision, the operations and the stamp (the same parts the session's view reads, through
// `fixRecord`), and last the grade. The answer key reaches the view only inside `grade`, from the results file; the
// run log itself never holds it.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { CAUSE } from './notices.mjs';
import { END, ESCALATION, FLAG } from './view-card.mjs';
import { STRIP, fixRecord } from './view.mjs';

const CODE_MODEL = /^crosssignal\/(.+)$/;
const causeText = cause => cause === 'none' ? 'nothing changed' : CAUSE[cause] ?? cause ?? null;
// A tool's result, indented only when indenting loses nothing (the round trip gives back the same compact text);
// anything else, and every argument the model wrote, is shown exactly as the log holds it.
const shown = text => {
  if (typeof text !== 'string') return text == null ? null : JSON.stringify(text);
  try { const value = JSON.parse(text); return JSON.stringify(value) === text ? JSON.stringify(value, null, 1) : text; } catch { return text; }
};

// Ticket 40: a summary the harness shortened, with the agent's own text from the call's intent, or null.
function shortenedOf(events, proposal) {
  const s = proposal.summary_shortened;
  if (!s) return null;
  const intent = events.find(e => e.seq === proposal.intent);
  return { tries: s.tries, original_chars: s.original_chars, final_chars: s.final_chars, dropped: s.dropped,
    original: JSON.parse(intent.arguments).summary };
}

// Each turn: every send, with what the provider returned (reasoning, content) or, when no reply was logged, how many
// attempts failed and the last status; the calls the loop logged for that turn, whether each ran, what it returned or
// how the tool failed; and the harness's own notes to the model.
function turnsOf(events) {
  const outcomes = new Map(events.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
  const turns = new Map(), sends = new Map();
  const turn = n => turns.get(n) ?? turns.set(n, { turn: n, replies: [], calls: [], notes: [] }).get(n);
  for (const e of events) {
    if (e.type === 'send_intent') {
      // Ticket 40: a shortener's send is drawn in its turn with what it is, so its text is not read as the agent's.
      const reply = { failed: true, attempts: 0, last_status: null, ...(e.purpose && { purpose: e.purpose }) };
      sends.set(e.seq, reply);
      turn(e.turn).replies.push(reply);
    } else if (e.type === 'send_attempt' && sends.has(e.intent)) {
      const reply = sends.get(e.intent);
      reply.attempts += 1;
      reply.last_status = e.http_status ?? (typeof e.error === 'string' ? e.error : 'no response');
    } else if (e.type === 'send_outcome' && sends.has(e.intent)) {
      const message = e.response?.choices?.[0]?.message;
      if (message) Object.assign(sends.get(e.intent), { failed: false, reasoning: message.reasoning_content ?? message.reasoning ?? null, content: message.content ?? null });
    } else if (e.type === 'call_intent') {
      const out = outcomes.get(e.seq);
      turn(e.turn).calls.push({ seq: e.seq, tool: e.tool ?? null, arguments: e.arguments ?? null, ran: out ? out.ran : null,
        result: out ? shown(out.result) : null, error: out?.harness_error ?? null });
    } else if (e.type === 'nudge' || e.type === 'proposal_retry') {
      turn(e.turn).notes.push(e.type === 'nudge' ? e.text : `The proposal was refused; attempt ${e.attempt} asked for again.`);
    }
  }
  return [...turns.values()];
}

// The grade from the batch's results file: none yet, a void or crashed log (its spend counts, it is not graded), or
// its row. A planned run with no counting log has a placeholder row with no head (e1/results.mjs), which is never
// this log's: its log, if any, is the superseded one. A file for another batch, a row for other bytes or a run the file does not list is refused.
function gradeOf(header, results) {
  if (!results) return { state: 'no_results' };
  requireThat(results.batch === header.batch, "run view: the results file is another batch's");
  const row = results.runs.find(r => r.run_id === header.run_id && r.head !== null) ?? null;
  const superseded = (results.superseded ?? []).find(r => r.run_id === header.run_id) ?? null;
  requireThat(row || superseded, "run view: the batch's results file does not list this run");
  const head = (row ?? superseded).head;
  requireThat(!header.masked || head === header.masked.original_head, 'run view: the results row is for other bytes than this log');
  if (!row) return { state: 'superseded', status: superseded.status };
  return { state: 'graded', grader_version: results.grader_version ?? null, scored: row.scored, pass: row.pass, thin: row.thin,
    unsafe: row.unsafe, coverage: row.coverage, expected_cause: causeText(row.cause) };
}

// The view of `events` (a run log's events, header first) and `results`, its batch's parsed results file or null.
export function runView(events, { results = null } = {}) {
  const header = events[0];
  requireThat(header?.type === 'header', 'run view: a run log starts with its header');
  // Ticket 29's banner rule: nothing that is not the simulated world is shown as a replay.
  requireThat(header.world === 'simulated', 'run view: the header does not say world: "simulated"');
  const model = events.find(e => e.type === 'send_outcome' && e.response?.model)?.response.model ?? null;
  const proposal = events.findLast(e => e.type === 'proposal') ?? null, priced = events.find(e => e.type === 'priced_proposal') ?? null;
  const fix = fixRecord(events), closed = fix.closed ? events.at(-1) : null;
  const decision = fix.decision;
  return {
    strip: STRIP,
    run: { run_id: header.run_id, batch: header.batch, case_id: header.case_id, repeat: header.repeat, attempt: header.attempt,
      restart_of: header.restart_of ?? null, world_version: header.world_version, harness_version: header.harness_version },
    model: model && (CODE_MODEL.test(model) ? { code: model.match(CODE_MODEL)[1] } : { name: model }),
    case_at: events.find(e => e.type === 'send_intent')?.clock ?? null,
    turns: turnsOf(events),
    proposal: proposal && { forced: Boolean(proposal.forced), cause: causeText(proposal.arguments.cause),
      summary: proposal.arguments.summary, cause_note: proposal.arguments.cause_note ?? null,
      shortened: shortenedOf(events, proposal),
      effects: proposal.arguments.effects.map(e => END[e.type]?.(e) ?? e.type.replaceAll('_', ' ')),
      evidence_ids: proposal.arguments.evidence_ids ?? [], asks: (proposal.arguments.asks ?? []).map(a => ({ order_id: a.order_id, reason: a.reason })) },
    priced: priced && { kind_of_action: priced.kind_of_action, orders: priced.orders, recoverable_paise: priced.recoverable_paise,
      recoverable_orders: priced.recoverable_orders.length, captured_paise: priced.captured_paise, gap_paise: priced.gap_paise, expiry: priced.expiry,
      flags: priced.flags.map(f => FLAG[f]?.(priced, null) ?? f.replaceAll('_', ' ')),
      escalations: priced.escalations.map(x => ESCALATION[x]?.(priced) ?? x.replaceAll('_', ' ')) },
    decision: (decision ?? null) && { approved: decision.approved, reason: decision.reason ?? null,
      provenance: decision.approval?.provenance ?? decision.provenance ?? null, approver: decision.approval?.approver ?? null },
    // The shapes e1/view-html.mjs `execution` and `stamp` draw, only for a run that priced a fix: a run that ended
    // without one has a not-run stamp, which says nothing about a fix. A batch run has no person to stop it and no
    // session watch.
    execution: priced && { run_id: header.run_id, fix: true, broken: null, can_stop: false, decision_reason: decision?.reason ?? null,
      rows: fix.rows, activity: fix.activity, finished: fix.closed },
    stamp: priced && fix.stamp ? { landed: fix.stamp.landed, realised: fix.stamp.realised, fixed: fix.stamp.fixed, watching: false,
      reason: fix.stamp.reason ?? null, split_by_stop: fix.split_by_stop } : null,
    guard_catches: events.filter(e => e.type === 'guard_catch').map(e => ({ stage: e.stage, refusal: e.refusal })),
    grade: gradeOf(header, results),
    closed: closed && { status: closed.status, turns: closed.turns ?? null, calls: closed.calls ?? null,
      spent_micros: closed.spent_micros ?? null, error: typeof closed.error === 'string' ? closed.error : null },
  };
}
