// Server-side chronology for a discovery queue entry. Event references are local to an attempt head.
// Only the investigation loop appends to history. A shortener has its own independent request.
import { readFileSync } from 'node:fs';
import { maskedFields } from './discovery-card.mjs';
import { recordedInput, recordedOutput } from './discovery-inspector.mjs';
import { historicalRequests } from './discovery-requests.mjs';
import { cardinality, sha256, verifyChain, VOID_STATUSES, ZERO } from './run-log.mjs';
import { restartId } from './run.mjs';

function read(source) {
  const chain = verifyChain(readFileSync(source.path, 'utf8'));
  if (!chain.ok || chain.head !== source.head || cardinality(chain.events).length) throw Error('Invalid attempt');
  const header = chain.events[0];
  if (header.run_id !== source.run_id || header.world !== 'simulated' || header.masked) throw Error('Wrong attempt');
  return chain.events;
}

function checkRestart(events, prior, previous) {
  const h = events[0], first = prior?.[0];
  if (h.attempt === 1 && !prior && h.restart_of === null) return;
  const restart = h.restart_of;
  if (h.attempt !== 2 || !restart || h.run_id !== restartId(restart.run_id)) throw Error('Invalid restart');
  // A process killed before its header was written leaves only the zero anchor.
  if (!first && restart.head === ZERO) return;
  const status = prior?.at(-1).status;
  if (!first || restart.head !== previous.head || first.attempt !== 1 || first.restart_of !== null || first.run_id !== restart.run_id
      || (!VOID_STATUSES.has(status) && status !== 'crashed')
      || ['batch', 'case_id', 'repeat', 'harness_version', 'world_version'].some(k => h[k] !== first[k]))
    throw Error('Unrelated attempt');
}

function toolCall(intent, outcome) {
  const returned = typeof outcome?.result === 'string';
  if (outcome && (typeof outcome.shown !== 'boolean' || typeof outcome.ran !== 'boolean'
      || (!returned && (outcome.shown || outcome.harness_error == null)))) throw Error('Incomplete outcome');
  if (returned && sha256(outcome.result) !== outcome.result_sha256) throw Error('Changed result');
  // Preserve a hash-checked result even when we cannot interpret its envelope.
  let result;
  if (returned) {
    try { result = JSON.parse(outcome.result); } catch { /* Display as plain text. */ }
  }
  const status = !outcome ? 'missing_outcome' : outcome.harness_error != null ? 'harness_error'
    : !outcome.ran ? 'refused' : result?.error != null ? 'tool_error'
    : !result || typeof result !== 'object' || Array.isArray(result) ? 'unknown_result' : 'ran';
  return {
    seq: intent.seq, tool: intent.tool, callId: typeof intent.call_id === 'string' ? intent.call_id : null,
    outcome: outcome?.seq ?? null, status, ran: outcome?.ran ?? null,
    arguments: intent.arguments, result: returned ? outcome.result : null, harness_error: outcome?.harness_error ?? null,
    returned, added_to_history: outcome?.shown ?? null,
    delivery: null, included_in: [], replies: [],
  };
}

// Match before masking. Each newly appended tool message can account for only one outcome.
// Once included, the verified append-only prefix carries it in every later investigation request.
function deliveries(events, sends, verified) {
  const main = sends.filter(s => s.purpose === 'investigation');
  for (const [i, send] of main.entries()) {
    const later = main.slice(i + 1);
    const delta = verified && later.length ? events[later[0].seq].new_messages.filter(m => m.role === 'tool') : [];
    for (const call of send.calls) {
      if (!call.added_to_history) continue;
      if (!later.length) { call.delivery = 'no_later_request'; continue; }
      if (!verified) { call.delivery = 'unavailable'; continue; }
      const id = events[call.seq].call_id, result = events[call.outcome].result;
      const match = delta.findIndex(m => typeof id === 'string' && id.length && m.tool_call_id === id && m.content === result);
      if (match < 0) { call.delivery = 'unmatched'; continue; }
      delta.splice(match, 1);
      call.delivery = 'included';
      call.included_in = later.map(s => s.seq);
      call.replies = later.flatMap(s => s.reply === null ? [] : [s.reply]);
    }
  }
}

function attempt(source, events) {
  const reconstruction = historicalRequests(source);
  if (reconstruction.status === 'verification_failed') throw Error('Changed request');
  const verified = reconstruction.status === 'verified';
  const boundary = events.find(e => e.type === 'priced_proposal');
  const prefix = boundary ? events.slice(0, boundary.seq) : events;
  const outcomes = new Map(prefix.filter(e => e.type === 'call_outcome').map(e => [e.intent, e]));
  const sends = new Map();
  let current;
  for (const e of prefix) {
    if (e.type === 'send_intent') {
      const shortening = e.purpose === 'shorten_summary';
      if (e.purpose !== undefined && !shortening) throw Error('Unknown invocation');
      const parent = current?.calls.at(-1);
      if (shortening && (parent?.tool !== 'propose' || current.turn !== e.turn || (parent.outcome !== null && parent.outcome < e.seq)))
        throw Error('Detached shortener');
      const send = {
        seq: e.seq, turn: e.turn, send: e.send, purpose: e.purpose ?? 'investigation',
        ...(shortening ? { parent_call: parent.seq, try: e.try } : { forced: e.forced, forced_by: e.forced_by }),
        input: recordedInput(e, verified), attempts: [], reply: null, calls: [], notes: [],
      };
      sends.set(e.seq, send);
      if (!shortening) {
        if (e.turn !== (current?.turn ?? 0) + 1 || current?.calls.some(c => c.outcome === null || c.outcome > e.seq))
          throw Error('Invalid turn order');
        current = send;
      }
    } else if (e.type === 'send_attempt') {
      const { seq, attempt, http_status, error, started_at, reserved_micros, settled_micros, backoff_ms, retry_after } = e;
      sends.get(e.intent).attempts.push({ seq, attempt, http_status, error, started_at, reserved_micros, settled_micros,
        backoff_ms, retry_after });
    } else if (e.type === 'send_outcome') {
      const send = sends.get(e.intent);
      send.output = recordedOutput(e);
      if (send.output.message) send.reply = e.seq;
    } else if (e.type === 'call_intent') {
      if (!current || current.turn !== e.turn || current.reply === null) throw Error('Detached call');
      current.calls.push(toolCall(e, outcomes.get(e.seq)));
    } else if (e.type === 'nudge' || e.type === 'proposal_retry' || e.type === 'proposal') {
      if (!current || current.turn !== e.turn || (e.type !== 'nudge' && !current.calls.some(c => c.seq === e.intent)))
        throw Error('Detached note');
      current.notes.push({ seq: e.seq, type: e.type, call: e.intent, attempt: e.attempt, text: e.text });
      if (e.type === 'proposal') {
        const call = prefix[e.intent];
        if (call.tool !== 'propose') throw Error('Detached proposal');
        current.proposal = { original: call.arguments, final: e.arguments, shortened: e.summary_shortened?.accepted === true,
          rendered: e.rendering !== undefined };
      }
    }
  }
  const invocations = [...sends.values()];
  deliveries(events, invocations, verified);
  const safe = maskedFields(invocations, prefix);
  if (!safe) throw Error('Unsafe history');
  // 02a already masked these copies after verifying their bytes. Keep a withheld body unavailable.
  const requests = new Map(reconstruction.requests?.map(r => [r.recorded.seq, r]));
  let previous;
  for (const send of safe) {
    const request = requests.get(send.seq);
    if (!request) continue;
    send.request = request;
    if (send.purpose === 'shorten_summary') continue;
    send.toolsChanged = previous != null && request.body != null
      && JSON.stringify(previous.tools) !== JSON.stringify(request.body.tools);
    previous = request.body;
  }
  // The trace stops at the priced proposal. Anything later belongs to the outcome stage.
  const ended = boundary ? 'priced_proposal' : events.at(-1).status ?? null;
  return { head: source.head, attempt: events[0].attempt, requests: reconstruction.status, ended, invocations: safe,
    harness_version: events[0].harness_version, prompt_version: reconstruction.prompt_version };
}

export function turnHistory(source, previous) {
  try {
    const events = read(source), prior = previous && read(previous);
    checkRestart(events, prior, previous);
    const attempts = prior ? [attempt(previous, prior)] : [];
    attempts.push(attempt(source, events));
    return { status: 'recorded', attempts };
  } catch {
    return { status: 'verification_failed' };
  }
}
