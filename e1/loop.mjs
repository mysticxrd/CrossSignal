// Tickets 15a and 15b: the agent loop (spec section 1 step 3; section 4 decisions 2, 4, 5 and 7; ADR 0004). One model-driven
// loop: code sends, runs the calls the model asks for and keeps the caps, and never orders the steps or judges
// whether the evidence is enough (owner, 2026-11-26). A turn may hold up to 5 read calls, run in the order listed;
// `wait` and `propose` must each be alone in their turn, or they are refused. A valid proposal ends the run and is
// sent to no model. At 30 calls the next send is a forced proposal: tools cut to `propose` and `tool_choice` naming
// it; the same happens when the run's money left is below the next send's reservation plus a forced proposal's.
// An intent line is on disk before every send and every call (section 7 decision 1), so a crash leaves it dangling
// and the crash closer (run-log.mjs) closes the file `crashed`.
//
// Provider trouble voids the run (ticket 15b), citing every attempt; a request the provider refuses as wrong (400,
// 413, 422) is the harness's own bug and fails it as `harness_error`. Two clocks (spec F6): agent time counts model
// and tool time only, and 15 minutes of it fails the run as `run_timeout`; the provider's backoff stays off it, and
// 30 minutes of wall time voids the run as `provider_unavailable`. A send error the loop doesn't know is not
// caught: the run log stays open and the crash closer closes it.
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { canonicalJson } from './canonical.mjs';
import { reserveMicros } from './price-card.mjs';
import { sendE1 } from './provider.mjs';
import { e1Request } from './request.mjs';
import { renderProposal } from './render.mjs';
import { REFUSED_STATUSES, VOID_STATUSES, closeNotRun, sha256 } from './run-log.mjs';
import { SHORTEN, SHORTEN_PROMPT, chars, judgeShortening, shortenRequest, summaryOnly } from './shorten.mjs';
import { ist } from './tools/core.mjs';

// The loop's settings, a part of the harness version beside the prompt version and the toolset version (GLOSSARY).
// `shorten_tries` (ticket 40): model calls that may shorten an over-length summary, 0 to send none.
export const LOOP_CAPS = Object.freeze({ calls: 30, reads_per_turn: 5, proposal_attempts: 2, nudges: 1, send_bytes: 300000,
  output_tokens: 8192, run_micros: 500000, agent_ms: 15 * 60000, wall_ms: 30 * 60000, send_ms: 180000, shorten_tries: 3 });
// The output limits a model batch may run under, in tokens a reply (owner, 2026-12-31). Reasoning counts towards the
// limit, and at high effort 8,192 cut off 7 of 76 probe replies, so the wide one is a safety stop that ordinary
// reasoning should not reach. There is no unlimited one: each send reserves its worst case, which has to fit the run's
// $0.50. The wide limit gets 270 s a send: the slowest probe reply came at 135 tokens a second, so a full one needs about
// 243 s, and Node's own fetch gives up at 300 s. Retries share those 270 s, so a full reply after a retry can time out.
// A limit is a loop setting, so each one is its own harness version.
export const OUTPUT_LIMITS = Object.freeze({ 8192: LOOP_CAPS,
  32768: Object.freeze({ ...LOOP_CAPS, output_tokens: 32768, send_ms: 270000 }) });
// What the loop itself tells the model. Fixed text, as the toolset's notes are; slots take tool names and numbers.
export const LOOP_NOTES = Object.freeze({
  alone: '{tool} must be alone in its turn, so it was not run. Call it again in a turn of its own.',
  turn_full: 'A turn may hold up to {max} calls, so this one was not run. Call it again in a later turn.',
  cap: 'No calls are left, so this one was not run. Call propose.',
  not_json: 'The arguments are not a JSON object. Call {tool} again with arguments that fit its schema.',
  nudge: 'Your last reply called no tool. Every reply must call at least one of the listed tools.',
  forced_nudge: 'Your last reply did not call propose. This reply may call only propose.',
  forced: 'No calls are left: this reply may call only propose.',
  forced_money: 'The run\'s budget is nearly spent: this reply may call only propose.',
});
export const LOOP_SETTINGS = Object.freeze({ caps: LOOP_CAPS, notes: LOOP_NOTES, alone: ['propose', 'wait'], reasoning_passed_back: false,
  shorten: { ...SHORTEN, prompt: SHORTEN_PROMPT } });
export const LOOP_HASH = sha256(canonicalJson(LOOP_SETTINGS));

// A tool name goes into a note only when the toolset defines it; the model's own text never reaches a fixed note.
const fill = (key, slots = {}) => LOOP_NOTES[key].replace(/\{(\w+)\}/g, (_, slot) => String(slots[slot]));
const refusal = (key, slots) => ({ error: { code: 'BAD_REQUEST_ERROR', description: 'The call was not run' }, note: fill(key, slots) });
// Nebius's tool shape for each toolset definition, in the toolset's order.
const asNebius = ({ name, description, schema }) => ({ type: 'function', function: { name, description, strict: true, parameters: schema } });
// A call goes back to the model in one fixed shape, whatever key order or extra fields the reply carried. The run
// log keeps replies as canonical JSON, which sorts keys, so a replay can rebuild the next request's bytes only if
// they never depended on the reply's own order.
export const wireCall = call => call && typeof call === 'object' ? { id: call.id, type: call.type,
  function: call.function && typeof call.function === 'object'
    ? { name: call.function.name, arguments: call.function.arguments } : call.function } : call;

// Section 7 decision 17: every call but propose counts, run or refused by the toolset or for not being alone; a call
// the loop cut for a cap (the 6th read of a turn, or one past the 30th) was never made, so it is not counted.
export const countCalls = events => events.filter(e => e.type === 'call_outcome' && e.counted).length;

// The status a send's error ends the run with (section 4 decision 7; spec F6), or null for one the loop doesn't know,
// which it leaves to the crash closer. An HTTP failure goes by its last attempt: a refused request is a fail, and
// every other status voids (retries spent on 429/5xx, a rejected key, no credit, a missing model). A ledger busy or
// locked past its 5 s timeout, or one whose accounting no longer matches, is `ledger_unavailable`; any other SQLite
// error (a constraint, an unclaimed run) is a harness bug and crashes.
const PROVIDER_ERRORS = new Set(['provider_http_failure', 'request_timeout', 'invalid_provider_json', 'incomplete_provider_output',
  'provider_candidate_mismatch', 'provider_usage_uncheckable', 'provider_response_size_limit', 'provider_secret_echo']);
// Node's fetch (undici) fails a connection with TypeError('fetch failed'), and a body cut off mid-read with
// TypeError('terminated'); both carry an undici socket or connect error as their cause.
const transportFailure = error => error instanceof TypeError
  && (['fetch failed', 'terminated'].includes(error.message) || /^(UND_ERR|ECONN|ETIMEDOUT|EPIPE)/.test(error.cause?.code ?? ''));
export function sendErrorStatus(error) {
  const name = error?.message;
  if (name === 'provider_http_failure' && REFUSED_STATUSES.has(error.attempts?.at(-1)?.httpStatus)) return 'harness_error';
  if (PROVIDER_ERRORS.has(name) || transportFailure(error)) return 'provider_unavailable';
  if (name === 'provider_model_mismatch') return 'model_version_changed';
  if (name === 'spend_ceiling_reached' || name === 'reservation_bound_broken') return name;
  if ((error?.code === 'ERR_SQLITE_ERROR' && [5, 6].includes(error.errcode)) || name === 'spend_accounting_mismatch') return 'ledger_unavailable';
  return null;
}

// Runs one run's loop on an open run log (its header written) and returns { status, ... }. `proposed` leaves the
// log open for approval (ticket 17); every fail status writes the stamp and `closed`. `budget` is the shared ledger
// with this run already claimed; `ms` is a monotonic clock in milliseconds, for the two time caps and the log's
// wall-time fields, never for anything the model sees.
export async function runLoop({ log, runId, card, key, budget, system, trigger, toolset, backend, clock, stateHash = null,
  fetchImpl, providerWait = sleep, ms = () => performance.now(), utc, caps = LOOP_CAPS, effort = 'low' }) {
  const start = ms(), at = () => Math.round(ms() - start);
  // Agent time (F6): each send's latency less the backoff it waited, plus each call's tool time.
  let agentMs = 0, spent = 0, forcedBy = null;
  const late = () => (agentMs >= caps.agent_ms ? 'run_timeout' : ms() - start >= caps.wall_ms ? 'provider_unavailable' : null);
  const times = () => ({ agent_ms: Math.round(agentMs), wall_ms: at() });
  // What this run's attempts hold in the ledger: the answered attempt's settled cost when the ledger took it, and
  // otherwise the reservation, which an unsettled attempt keeps.
  const charge = (made, settled) => { for (const a of made) spent += settled && a === made.at(-1) ? a.settledMicros : a.reservedMicros; };
  const allTools = toolset.definitions.map(asNebius);
  const proposeOnly = allTools.filter(t => t.function.name === 'propose');
  const history = [];
  // Ticket 45C2: every result the model was shown, as the judge reads them (e1/judge.mjs judgeInput), for the claims.
  const shown = [];
  // `logged`: messages already in the run log. The system prompt is logged by its prompt version, never as text;
  // the trigger record and every later message are logged once, in the send that first carries them.
  let sent = 0, calls = 0, nudges = 0, attempts = 0, turn = 0, forced = false, logged = 1;
  const end = (status, fields = {}) => {
    // "Settled within the run cap" is checked after the run (section 7 decision 12): forced proposals are reserved
    // for, but a nudge or a malformed retry after one can still cross it. A void status already says the run is unusable.
    const over = spent > caps.run_micros && !VOID_STATUSES.has(status) ? 'reservation_bound_broken' : status;
    const all = { calls, turns: turn, ...times(), spent_micros: spent, ...fields };
    closeNotRun(log, over, all);
    return { status: over, ...all };
  };

  for (;;) {
    turn += 1;
    const overdue = late();
    if (overdue) return end(overdue);
    const request = () => e1Request({ card, effort, system, trigger, history, outputCap: caps.output_tokens, tools: forced ? proposeOnly : allTools,
      toolChoice: forced ? { type: 'function', function: { name: 'propose' } } : 'required' });
    let body = request(), payload = JSON.stringify(body);
    // Section 7 decision 12: the proposal is forced unless the money left covers this send and one forced proposal
    // after it, each reserved at this send's size. Once forced, the forced send goes regardless.
    if (!forced && caps.run_micros - spent < 2 * reserveMicros(card, Buffer.byteLength(payload), caps.output_tokens)) {
      forced = true; forcedBy = 'money';
      history.push({ role: 'user', content: LOOP_NOTES.forced_money });
      body = request(); payload = JSON.stringify(body);
    }
    const bytes = Buffer.byteLength(payload);
    // Spec step 3: more than 300k bytes in one send is a fail, found before anything is sent or reserved.
    if (bytes > caps.send_bytes) return end('context_overflow', { request_bytes: bytes });
    const sending = await transmit(body, payload, { forced, ...(forced && { forced_by: forcedBy }), new_messages: body.messages.slice(logged) });
    logged = body.messages.length;
    if (sending.ended) return end(...sending.ended);
    // The time caps are checked before each send and each call, not here: a reply that arrives after a cap is paid
    // for, so a lone valid proposal in it still counts, while any read it asks for is not run.
    const result = sending.result;
    const message = result.message, asked = message.tool_calls ?? [];
    // Reasoning stays in the run log only (ticket 02, finding 4): the assistant turn goes back without it. A turn
    // with no calls goes back with text, never null, since an OpenAI-style API may refuse an empty assistant turn.
    history.push({ role: 'assistant', content: message.content ?? (asked.length > 0 ? null : ''),
      ...(asked.length > 0 && { tool_calls: asked.map(wireCall) }) });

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
        if (outcome.ended) return end(...outcome.ended);
        if (outcome.overdue) return end(outcome.overdue);
        if (outcome.proposed) {
          const shortened = outcome.shortening?.accepted ? { summary_shortened: outcome.shortening } : {};
          // A toolset that takes claims (version 4) gets them resolved here, against the results this run was shown;
          // a claim code cannot resolve is kept with its reason, and the proposal stands. Ticket 45D: code then writes
          // each figure (e1/render.mjs), and the rendered proposal is the one logged, priced and approved.
          const claims = toolset.claims ? toolset.claims(outcome.args.claims, shown) : null;
          const made = claims && renderProposal(outcome.args, claims), official = made ? made.proposal : outcome.args;
          log.append('proposal', { turn, intent: outcome.intent, forced, ...(forced && { forced_by: forcedBy }), arguments: official,
            ...(made && { claims, rendering: made.rendering }), result: outcome.envelope, ...shortened });
          if (spent > caps.run_micros) return end('reservation_bound_broken');
          return { status: 'proposed', calls, turns: turn, forced, forced_by: forcedBy, proposal: official,
            priced: outcome.envelope.result, ...times(), spent_micros: spent };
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
        const overtime = late();
        if (overtime) return end(overtime);
        if (name !== 'wait') reads += 1;
        const outcome = await answer(call, null, { counted: true });
        if (outcome.harnessError) return end('harness_error', { error: outcome.harnessError });
      }
    }
    if (calls >= caps.calls && !forced) {
      forced = true; forcedBy = 'calls';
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
      try { envelope = await toolset.call(name, args, { backend, clock }); agentMs += ms() - began; } catch (error) {
        agentMs += ms() - began;
        // A throwing tool is a harness error (section 4): its outcome is written, so no intent is left dangling.
        log.append('call_outcome', { intent: intent.seq, counted, ran: true, shown: false, harness_error: String(error?.message ?? error),
          clock: clock.now(), latency_ms: Math.round(ms() - began), t_ms: at() });
        return { harnessError: String(error?.message ?? error) };
      }
    }
    // Ticket 40: a model run's proposal refused for its summary's length alone gets up to `shorten_tries` model calls
    // that shorten the summary, between this call's intent and its outcome. An accepted one is proposed in place of
    // the model's, which call_intent keeps. A code card has no model to ask, so its refusal goes back as before.
    let shortening = null, overdue = null;
    if (proposal && byLoop === null && summaryOnly(envelope) && caps.shorten_tries > 0 && card.provider !== 'code') {
      const tried = await shorten(args.summary);
      if (tried.ended) return { ended: tried.ended };
      shortening = tried.shortening;
      overdue = tried.overdue ?? null;
      if (shortening.accepted) {
        args = { ...args, summary: tried.text };
        const again = ms();
        try { envelope = await toolset.call(name, args, { backend, clock }); agentMs += ms() - again; } catch (error) {
          agentMs += ms() - again;
          log.append('call_outcome', { intent: intent.seq, counted, ran: true, shown: false, harness_error: String(error?.message ?? error),
            shortening, clock: clock.now(), latency_ms: Math.round(ms() - began), t_ms: at() });
          return { harnessError: String(error?.message ?? error) };
        }
      }
    }
    const proposed = proposal && envelope.error === undefined;
    const text = JSON.stringify({ ...envelope, as_of: ist(clock.now()), calls_left: Math.max(caps.calls - calls, 0) });
    // `shown`: the model was sent this result; a valid proposal's is not (spec step 3), which the thin-pass check needs.
    log.append('call_outcome', { intent: intent.seq, counted, ran: byLoop === null, shown: !proposed, result: text,
      result_sha256: sha256(text), clock: clock.now(), ...(stateHash && { state: stateHash() }), ...(shortening && { shortening }),
      latency_ms: Math.round(ms() - began), t_ms: at() });
    if (!proposed) {
      history.push({ role: 'tool', tool_call_id: call.id, content: text });
      shown.push({ tool: name, arguments: raw, text });
    }
    return { intent: intent.seq, proposed, args, envelope, shortening, overdue };
  }

  // Shortens `original` by up to `shorten_tries` sends, each reserved in the ledger like any send and logged as one
  // (purpose shorten_summary), none of them a counted call or a proposal attempt. The loop ends at the first reply code
  // accepts (judgeShortening) or after the last try; a try the run's money left cannot reserve is not sent, nor one
  // after a time cap, which then ends the run. Provider trouble voids the run, as on any send.
  async function shorten(original) {
    const sends = [];
    let last = null, tries = 0, money = false, overdue = null;
    while (tries < caps.shorten_tries) {
      overdue = late();
      if (overdue) break;
      const body = shortenRequest({ card, text: original, last }), payload = JSON.stringify(body);
      if (caps.run_micros - spent < reserveMicros(card, Buffer.byteLength(payload), SHORTEN.output_tokens)) { money = true; break; }
      tries += 1;
      const sending = await transmit(body, payload, { purpose: 'shorten_summary', try: tries, new_messages: body.messages.slice(1) });
      if (sending.ended) return { ended: sending.ended };
      sends.push(sending.intent);
      last = judgeShortening(original, sending.result.message.content);
      if (last.accepted) {
        return { text: last.text, shortening: { accepted: true, original_chars: chars(original), final_chars: last.length, tries,
          dropped: last.dropped, sends } };
      }
    }
    return { overdue, shortening: { accepted: false, original_chars: chars(original), tries, sends,
      ...(money && { stopped: 'money' }), ...(overdue && { stopped: 'time' }),
      ...(last && { last_chars: last.length, last_added: last.added.length }) } };
  }

  // One send: its intent, its attempts and outcome in the run log, its charge and agent time. Returns { result, intent }
  // or, on a refused request or provider or ledger trouble, { ended: [status, fields] } for `end`;
  // an error the loop doesn't know is thrown.
  async function transmit(body, payload, fields) {
    sent += 1;
    const intent = log.append('send_intent', { turn, send: sent, ...fields,
      request_sha256: sha256(payload), request_bytes: Buffer.byteLength(payload), clock: clock.now(), t_ms: at() });
    const before = ms();
    let waited = 0, persisted = false;
    // Backoff is timed as it happens, so agent time leaves it out however long Retry-After asks for.
    const wait = async (...args) => {
      const began = ms();
      try { await providerWait(...args); } finally { waited += ms() - began; }
    };
    let result;
    try {
      result = await sendE1({ body, card, key, budget, runId, send: sent, fetchImpl, wait, utc,
        // AbortSignal.timeout takes whole milliseconds only, and performance.now() is fractional.
        timeoutMs: Math.max(1, Math.floor(Math.min(caps.send_ms, caps.wall_ms - (ms() - start)))),
        persist: async answer => {
          for (const a of answer.attempts) log.append('send_attempt', attemptFields(intent.seq, a));
          log.append('send_outcome', { intent: intent.seq, turn, response: answer.raw, settled_micros: answer.attempts.at(-1).settledMicros,
            latency_ms: Math.round(ms() - before), backoff_ms: Math.round(waited), t_ms: at() });
          persisted = true;
        } });
    } catch (error) {
      const status = sendErrorStatus(error);
      if (status === null) throw error;
      // The log cites every attempt, unless the answer was already logged and only the ledger's settle failed. A
      // broken reservation bound keeps the answer it came with as the send's outcome.
      const made = error.attempts ?? [];
      if (!persisted) for (const a of made) log.append('send_attempt', attemptFields(intent.seq, a));
      if (error.result && !persisted) {
        log.append('send_outcome', { intent: intent.seq, turn, response: error.result.raw, settled_micros: null,
          latency_ms: Math.round(ms() - before), backoff_ms: Math.round(waited), t_ms: at() });
      }
      charge(made, false);
      agentMs += ms() - before - waited;
      return { ended: [status, { error: error.message, send: intent.seq, attempts: made.length }] };
    }
    charge(result.attempts, true);
    agentMs += ms() - before - waited;
    return { result, intent: intent.seq };
  }
}

// One transport attempt as the run log keeps it (section 7 decision 13), with only the fields the attempt has.
function attemptFields(intent, a) {
  const fields = { intent, attempt: a.attempt, http_status: a.httpStatus ?? null, reserved_micros: a.reservedMicros,
    settled_micros: a.settledMicros, backoff_ms: a.backoffMs, retry_after: a.retryAfter, error: a.error, started_at: a.startedAt,
    in_context: false };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}
