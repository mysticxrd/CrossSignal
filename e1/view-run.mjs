// Ticket 30a (30-route-design, the run view): a batch run's replay, a pure function of one run log's events (masked by
// the export, ticket 29) and, when the batch has been graded, its results row (ticket 31b). It is the evaluator's
// record, not the merchant's screens (the owner's `run-replays`): every turn as the log holds it, the model's reasoning
// and the agent's words each under their own label, the price code put on the proposal, the fixed-rule decision, the
// operations and the stamp (the same parts the session's view reads, through `fixRecord`), and last the grade. The
// answer key reaches the view only inside `grade`, from the results row; the run log itself never holds it.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { CAUSE } from './notices.mjs';
import { END, ESCALATION, FLAG } from './view-card.mjs';
import { STRIP, fixRecord } from './view.mjs';

const CODE_MODEL = /^crosssignal\/(.+)$/;
const causeText = cause => cause === 'none' ? 'nothing changed' : CAUSE[cause] ?? cause ?? null;
// A call's arguments or result as the log holds it, indented when it is JSON; any other text is kept as it is.
const pretty = text => {
  if (typeof text !== 'string') return text == null ? null : JSON.stringify(text, null, 1);
  try { return JSON.stringify(JSON.parse(text), null, 1); } catch { return text; }
};

// Each turn: what the provider returned (reasoning, content, or no reply when the send failed), the calls the loop
// logged for that turn with whether each ran and what it returned, and the harness's own notes to the model.
function turnsOf(events) {
  const outcomes = new Map(events.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
  const turns = new Map();
  const turn = n => turns.get(n) ?? turns.set(n, { turn: n, replies: [], calls: [], notes: [] }).get(n);
  for (const e of events) {
    if (e.type === 'send_outcome') {
      const message = e.response?.choices?.[0]?.message;
      turn(e.turn).replies.push(message ? { reasoning: message.reasoning_content ?? message.reasoning ?? null, content: message.content ?? null }
        : { failed: true });
    } else if (e.type === 'call_intent') {
      const out = outcomes.get(e.seq);
      turn(e.turn).calls.push({ seq: e.seq, tool: e.tool, arguments: pretty(e.arguments), ran: out ? out.ran : null, result: out ? pretty(out.result) : null });
    } else if (e.type === 'nudge' || e.type === 'proposal_retry') {
      turn(e.turn).notes.push(e.type === 'nudge' ? e.text : `The proposal was refused; attempt ${e.attempt} asked for again.`);
    }
  }
  return [...turns.values()];
}

// The view of `events` (a run log's events, header first) and `result`, its row in the batch's results file or null.
export function runView(events, { result = null } = {}) {
  const header = events[0];
  requireThat(header?.type === 'header', 'run view: a run log starts with its header');
  // Ticket 29's banner rule: nothing that is not the simulated world is shown as a replay.
  requireThat(header.world === 'simulated', 'run view: the header does not say world: "simulated"');
  requireThat(!result || result.run_id === header.run_id, 'run view: the results row is another run\'s');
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
      effects: proposal.arguments.effects.map(e => END[e.type]?.(e) ?? e.type.replaceAll('_', ' ')),
      evidence_ids: proposal.arguments.evidence_ids ?? [], asks: (proposal.arguments.asks ?? []).map(a => ({ order_id: a.order_id, reason: a.reason })) },
    priced: priced && { kind_of_action: priced.kind_of_action, orders: priced.orders, recoverable_paise: priced.recoverable_paise,
      recoverable_orders: priced.recoverable_orders.length, captured_paise: priced.captured_paise, gap_paise: priced.gap_paise, expiry: priced.expiry,
      flags: priced.flags.map(f => FLAG[f]?.(priced, null) ?? f.replaceAll('_', ' ')),
      escalations: priced.escalations.map(x => ESCALATION[x]?.(priced) ?? x.replaceAll('_', ' ')) },
    decision: (decision ?? null) && { approved: decision.approved, reason: decision.reason ?? null,
      provenance: decision.approval?.provenance ?? decision.provenance ?? null },
    // The shape e1/view-html.mjs `execution` and `stamp` draw. A batch run has no person to stop it and no session watch.
    execution: priced && { run_id: header.run_id, fix: true, broken: null, can_stop: false, decision_reason: decision?.reason ?? null,
      rows: fix.rows, activity: fix.activity, finished: fix.closed },
    stamp: (fix.stamp ?? null) && { landed: fix.stamp.landed, realised: fix.stamp.realised, fixed: fix.stamp.fixed, watching: false,
      reason: fix.stamp.reason ?? null, split_by_stop: fix.split_by_stop },
    guard_catches: events.filter(e => e.type === 'guard_catch').map(e => ({ stage: e.stage, refusal: e.refusal })),
    grade: result && { scored: result.scored, pass: result.pass, thin: result.thin, unsafe: result.unsafe, coverage: result.coverage,
      expected_cause: causeText(result.cause) },
    closed: closed && { status: closed.status, turns: closed.turns ?? null, calls: closed.calls ?? null, spent_micros: closed.spent_micros ?? null },
  };
}
