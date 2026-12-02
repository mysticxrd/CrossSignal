// Ticket 15a: the agent loop (spec section 1 step 3; section 4 decisions 2, 4, 5 and 7; ADR 0004). One model-driven
// loop: code sends, runs the calls the model asks for and keeps the caps, and never orders the steps or judges
// whether the evidence is enough (owner, 2026-11-26). A turn may hold up to 5 read calls, run in the order listed;
// `wait` and `propose` must each be alone in their turn, or they are refused. A valid proposal ends the run and is
// sent to no model. At 30 calls the next send is a forced proposal: tools cut to `propose` and `tool_choice` naming
// it. An intent line is on disk before every send and every call (section 7 decision 1), so a crash leaves it
// dangling and the crash closer (run-log.mjs) closes the file `crashed`.
//
// A send that throws is not caught here: the run log stays open and the crash closer closes it. Ticket 15b turns
// provider trouble into void statuses and keeps backoff off the agent's clock (spec F6).
import { performance } from 'node:perf_hooks';
import { canonicalJson } from './canonical.mjs';
import { sendE1 } from './provider.mjs';
import { e1Request } from './request.mjs';
import { closeNotRun, sha256 } from './run-log.mjs';
import { ist } from './tools/core.mjs';

// The loop's settings, a part of the harness version beside the prompt version and the toolset version (GLOSSARY).
export const LOOP_CAPS = Object.freeze({ calls: 30, reads_per_turn: 5, proposal_attempts: 2, nudges: 1, send_bytes: 300000,
  output_tokens: 8192 });
// What the loop itself tells the model. Fixed text, as the toolset's notes are; slots take tool names and numbers.
export const LOOP_NOTES = Object.freeze({
  alone: '{tool} must be alone in its turn, so it was not run. Call it again in a turn of its own.',
  turn_full: 'A turn may hold up to {max} calls, so this one was not run. Call it again in a later turn.',
  cap: 'No calls are left, so this one was not run. Call propose.',
  not_json: 'The arguments are not a JSON object. Call {tool} again with arguments that fit its schema.',
  nudge: 'Your last reply called no tool. Every reply must call at least one of the listed tools.',
  forced_nudge: 'Your last reply did not call propose. No calls are left: this reply may call only propose.',
  forced: 'No calls are left: this reply may call only propose.',
});
export const LOOP_SETTINGS = Object.freeze({ caps: LOOP_CAPS, notes: LOOP_NOTES, alone: ['propose', 'wait'], reasoning_passed_back: false });
export const LOOP_HASH = sha256(canonicalJson(LOOP_SETTINGS));

// A tool name goes into a note only when the toolset defines it; the model's own text never reaches a fixed note.
const fill = (key, slots = {}) => LOOP_NOTES[key].replace(/\{(\w+)\}/g, (_, slot) => String(slots[slot]));
const refusal = (key, slots) => ({ error: { code: 'BAD_REQUEST_ERROR', description: 'The call was not run' }, note: fill(key, slots) });
// Nebius's tool shape for each toolset definition, in the toolset's order.
const asNebius = ({ name, description, schema }) => ({ type: 'function', function: { name, description, strict: true, parameters: schema } });

// Section 7 decision 17: every call but propose counts, run or refused by the toolset or for not being alone; a call
// the loop cut for a cap (the 6th read of a turn, or one past the 30th) was never made, so it is not counted.
export const countCalls = events => events.filter(e => e.type === 'call_outcome' && e.counted).length;

// Runs one run's loop on an open run log (its header written) and returns { status, ... }. `proposed` leaves the
// log open for approval (ticket 17); every fail status writes the stamp and `closed`. `budget` is the shared ledger
// with this run already claimed; `ms` is a monotonic clock in milliseconds, for the log's wall-time fields only.
export async function runLoop({ log, runId, card, key, budget, system, trigger, toolset, backend, clock, stateHash = null,
  fetchImpl, providerWait, ms = () => performance.now(), caps = LOOP_CAPS }) {
  const start = ms(), at = () => Math.round(ms() - start);
  const allTools = toolset.definitions.map(asNebius);
  const proposeOnly = allTools.filter(t => t.function.name === 'propose');
  const history = [];
  // `logged`: messages already in the run log. The system prompt is logged by its prompt version, never as text;
  // the trigger record and every later message are logged once, in the send that first carries them.
  let sent = 0, calls = 0, nudges = 0, attempts = 0, turn = 0, forced = false, logged = 1;
  const end = (status, fields = {}) => {
    closeNotRun(log, status, { calls, turns: turn, ...fields });
    return { status, calls, turns: turn, ...fields };
  };

  for (;;) {
    turn += 1;
    const body = e1Request({ card, system, trigger, history, outputCap: caps.output_tokens, tools: forced ? proposeOnly : allTools,
      toolChoice: forced ? { type: 'function', function: { name: 'propose' } } : 'required' });
    const payload = JSON.stringify(body);
    const bytes = Buffer.byteLength(payload);
    // Spec step 3: more than 300k bytes in one send is a fail, found before anything is sent or reserved.
    if (bytes > caps.send_bytes) return end('context_overflow', { request_bytes: bytes });
    sent += 1;
    const intent = log.append('send_intent', { turn, send: sent, forced, request_sha256: sha256(payload), request_bytes: bytes,
      new_messages: body.messages.slice(logged), clock: clock.now(), t_ms: at() });
    logged = body.messages.length;
    const before = ms();
    const result = await sendE1({ body, card, key, budget, runId, send: sent, fetchImpl, wait: providerWait,
      persist: async answer => {
        for (const a of answer.attempts) log.append('send_attempt', attemptFields(intent.seq, a));
        log.append('send_outcome', { intent: intent.seq, turn, response: answer.raw, settled_micros: answer.attempts.at(-1).settledMicros,
          latency_ms: Math.round(ms() - before), t_ms: at() });
      } });
    const message = result.message, asked = message.tool_calls ?? [];
    // Reasoning stays in the run log only (ticket 02, finding 4): the assistant turn goes back without it. A turn
    // with no calls goes back with text, never null, since an OpenAI-style API may refuse an empty assistant turn.
    history.push({ role: 'assistant', content: message.content ?? (asked.length > 0 ? null : ''),
      ...(asked.length > 0 && { tool_calls: asked }) });

    // A reply that calls nothing, or a forced reply that does not call propose, gets one nudge a run, then fails.
    // `finish_reason` is logged with the nudge: `length` means the reply hit the output cap before it called a tool.
    if (!asked.some(c => !forced || c.function?.name === 'propose')) {
      for (const call of asked) await answer(call, refusal('cap'), { counted: false });
      if (nudges >= caps.nudges) return end('no_action', { finish_reason: result.finishReason });
      nudges += 1;
      const text = forced ? LOOP_NOTES.forced_nudge : LOOP_NOTES.nudge;
      log.append('nudge', { turn, text, finish_reason: result.finishReason, t_ms: at() });
      history.push({ role: 'user', content: text });
      continue;
    }

    let reads = 0, proposalTried = false;
    for (const call of asked) {
      const name = call.function?.name, lone = asked.length === 1;
      if (name === 'propose') {
        const outcome = await answer(call, lone ? null : refusal('alone', { tool: name }), { counted: false, proposal: lone });
        if (outcome.harnessError) return end('harness_error', { error: outcome.harnessError });
        if (outcome.proposed) {
          log.append('proposal', { turn, intent: outcome.intent, forced, arguments: outcome.args, result: outcome.envelope });
          return { status: 'proposed', calls, turns: turn, forced, proposal: outcome.args, priced: outcome.envelope.result };
        }
        // One proposal attempt a turn, however many propose calls it holds. A propose refused for not being alone
        // counts too: it is not counted as a call, so without this a model repeating it would never end the run.
        if (!proposalTried) {
          proposalTried = true; attempts += 1;
          log.append('proposal_retry', { turn, attempt: attempts, intent: outcome.intent, t_ms: at() });
          if (attempts >= caps.proposal_attempts) return end('malformed_proposal');
        }
      } else if (forced || calls >= caps.calls) {
        await answer(call, refusal('cap'), { counted: false });
      } else if (name === 'wait' && !lone) {
        await answer(call, refusal('alone', { tool: name }), { counted: true });
      } else if (name !== 'wait' && reads >= caps.reads_per_turn) {
        await answer(call, refusal('turn_full', { max: caps.reads_per_turn }), { counted: false });
      } else {
        if (name !== 'wait') reads += 1;
        const outcome = await answer(call, null, { counted: true });
        if (outcome.harnessError) return end('harness_error', { error: outcome.harnessError });
      }
    }
    if (calls >= caps.calls && !forced) {
      forced = true;
      history.push({ role: 'user', content: LOOP_NOTES.forced });
    }
  }

  // Answers one call: writes its intent, runs it (or gives `refused`), writes its outcome and, unless the run ends
  // here, hands the result to the model with as_of and calls_left (section 4 decision 4).
  async function answer(call, refused, { counted, proposal = false }) {
    const name = call.function?.name ?? null, raw = call.function?.arguments ?? null;
    const before = { clock: clock.now(), ...(stateHash && { state: stateHash() }) };
    const intent = log.append('call_intent', { turn, call_id: call.id ?? null, tool: name, arguments: raw, ...before, t_ms: at() });
    const began = ms();
    if (counted) calls += 1;
    let args = null;
    // -0 becomes 0: the run log holds only plain JSON values, and the proposal event logs these arguments.
    try { args = JSON.parse(raw, (k, v) => (Object.is(v, -0) ? 0 : v)); } catch { /* refused below */ }
    const valid = args !== null && typeof args === 'object' && !Array.isArray(args);
    // `ran`: the toolset ran the call; false when the loop refused it (not alone, a cap, arguments that are not JSON).
    const known = toolset.definitions.some(d => d.name === name);
    const byLoop = refused ?? (valid ? null : refusal('not_json', { tool: known ? name : 'the tool' }));
    let envelope = byLoop;
    if (envelope === null) {
      try { envelope = await toolset.call(name, args, { backend, clock }); } catch (error) {
        // A throwing tool is a harness error (section 4): its outcome is written, so no intent is left dangling.
        log.append('call_outcome', { intent: intent.seq, counted, ran: true, shown: false, harness_error: String(error?.message ?? error),
          clock: clock.now(), latency_ms: Math.round(ms() - began), t_ms: at() });
        return { harnessError: String(error?.message ?? error) };
      }
    }
    const proposed = proposal && envelope.error === undefined;
    const text = JSON.stringify({ ...envelope, as_of: ist(clock.now()), calls_left: Math.max(caps.calls - calls, 0) });
    // `shown`: the model was sent this result; a valid proposal's is not (spec step 3), which the thin-pass check needs.
    log.append('call_outcome', { intent: intent.seq, counted, ran: byLoop === null, shown: !proposed, result: text,
      result_sha256: sha256(text), clock: clock.now(), ...(stateHash && { state: stateHash() }),
      latency_ms: Math.round(ms() - began), t_ms: at() });
    if (!proposed) history.push({ role: 'tool', tool_call_id: call.id, content: text });
    return { intent: intent.seq, proposed, args, envelope };
  }
}

// One transport attempt as the run log keeps it (section 7 decision 13), with only the fields the attempt has.
function attemptFields(intent, a) {
  const fields = { intent, attempt: a.attempt, http_status: a.httpStatus ?? null, reserved_micros: a.reservedMicros,
    settled_micros: a.settledMicros, backoff_ms: a.backoffMs, retry_after: a.retryAfter, error: a.error, started_at: a.startedAt,
    in_context: false };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}
