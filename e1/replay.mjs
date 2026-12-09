// Replay one attempt. Only provider replies and out-of-process timing come from the recording.
import { closeSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { harnessVersion } from './batch.mjs';
import { canonicalJson } from './canonical.mjs';
import { openCaseClock } from './clock.mjs';
import { CODE_KEY } from './code-provider.mjs';
import { NO_CONTROLS } from './controls.mjs';
import { finishProposed } from './finish.mjs';
import { runLoop } from './loop.mjs';
import { cardinality, createRunLog, sha256, verifyChain, VOID_STATUSES } from './run-log.mjs';
import { openSimulator } from './simulator.mjs';
import { ist } from './tools/core.mjs';
import { TOOLSET } from './tools/index.mjs';

export function readRecording(path) {
  const bytes = readFileSync(path), chain = verifyChain(bytes.toString('utf8'));
  if (!chain.ok) throw new Error(`invalid_log: breaks its hash chain at seq ${chain.error.seq}: ${chain.error.reason}`);
  const broken = cardinality(chain.events);
  if (broken.length) throw new Error(`invalid_log: ${broken[0]}`);
  return { bytes, events: chain.events };
}

// Both offline providers construct calls in this wire order. Canonical JSONL preserved the arguments string
// but sorted the surrounding keys. The next send_intent checks the wire bytes recovered here.
function replyOf(outcome) {
  const raw = structuredClone(outcome.response), message = raw.choices[0].message;
  if (message.tool_calls) message.tool_calls = message.tool_calls.map(({ id, type, function: fn }) =>
    ({ id, type, function: { name: fn.name, arguments: fn.arguments } }));
  return new Response(JSON.stringify(raw));
}

function describe(value) {
  const text = canonicalJson(value) ?? '(missing)';
  return text.length < 96 ? text : `sha256=${sha256(text)}`;
}

export async function replayRecording({ events, bytes }, { world, key, rebuild, card, system, fixedTime = false }) {
  const header = Object.fromEntries(Object.entries(events[0]).filter(([key]) => !['seq', 'prev', 'type'].includes(key)));
  const last = events.at(-1);
  const changed = harnessVersion({ system }) !== header.harness_version;
  const unsupported = events.find(e => e.type === 'resume' || e.type === 'stop' ||
    (e.type === 'decision' && /^(switch|stop)_/.test(e.reason)) ||
    (e.type === 'send_attempt' && e.http_status !== 200));
  if (unsupported || VOID_STATUSES.has(last.status) || ['run_timeout', 'crashed'].includes(last.status))
    return { status: 'unreproducible', detail: `${header.run_id} seq ${(unsupported ?? last).seq}: missing external timing, transport or control input` };

  const dir = mkdtempSync(join(tmpdir(), 'e1-replay-')), path = join(dir, 'replay.jsonl');
  let writer, budget, sim, failure;
  try {
    const clock = openCaseClock({ world, now: key.now });
    sim = openSimulator({ world, clock: clock.now, journal: join(dir, 'replay.sim.jsonl'), rebuild });
    // A replay sends nothing, so its own ledger takes any amount: a priced card's reservations are rebuilt, not spent.
    budget = new OrderBudget(':memory:', Number.MAX_SAFE_INTEGER);
    budget.claim(header.run_id, card.provider);
    writer = createRunLog(path, header);
    let turn = 0;
    function check(type, fields) {
      if (failure) throw failure; // finishProposed also tries to stamp a crash on a failed append.
      // A crash stamp in finishProposed's cleanup follows a thrown execution or I/O error. Let the
      // original exception escape instead of replacing it with a difference at the cleanup stamp.
      if (fields.status === 'crashed' && ['stamp', 'closed'].includes(type)) return fields;
      const expected = events[writer.seq];
      const actual = { ...fields, seq: writer.seq, prev: writer.head, type };
      turn = fields.turn ?? turn;
      // Keep only external observations, before hashing, so approval head and nonce are computed normally.
      // send_attempt.backoff_ms is a chosen retry delay, not measured wall time.
      if (!fixedTime && expected?.type === type) {
        for (const key of ['started_at', 't_ms', 'latency_ms', 'agent_ms', 'wall_ms', ...(type === 'send_outcome' ? ['backoff_ms'] : [])]) {
          if (Object.hasOwn(fields, key) && Object.hasOwn(expected, key)) fields[key] = actual[key] = expected[key];
        }
      }
      for (const field of ['type', ...new Set([...Object.keys(actual), ...Object.keys(expected ?? {})])]) {
        if (!isDeepStrictEqual(actual[field], expected?.[field])) {
          failure = new Error(`replay_mismatch: ${header.run_id} turn ${turn} seq ${writer.seq} ${type}.${field}: expected ${describe(expected?.[field])}, got ${describe(actual[field])}`);
          throw failure;
        }
      }
      return fields;
    }
    const log = {
      path, get seq() { return writer.seq; }, get head() { return writer.head; },
      append(type, fields) { return writer.append(type, check(type, { ...fields })); },
      close(status, fields) { return writer.close(status, check('closed', { ...fields, status })); },
    };
    const replies = new Map(events.filter(e => e.type === 'send_outcome').map(e => [e.intent, e]));
    const fetchImpl = async (_url, { body }) => {
      const intent = events[writer.seq - 1];
      if (sha256(body) !== intent.request_sha256 || Buffer.byteLength(body) !== intent.request_bytes) {
        failure = new Error(`replay_mismatch: ${header.run_id} turn ${turn} seq ${intent.seq} transport request bytes`);
        throw failure;
      }
      const outcome = replies.get(intent.seq);
      if (!outcome) throw new Error(`unreproducible: missing response for seq ${writer.seq - 1}`);
      replies.delete(outcome.intent);
      return replyOf(outcome);
    };
    const result = await runLoop({ log, runId: header.run_id, card, key: CODE_KEY, budget, system,
      trigger: { alert: 'store_revenue_dip', now: ist(key.now) }, toolset: TOOLSET, backend: sim.backend, clock,
      stateHash: sim.stateHash, fetchImpl, ms: () => 0, utc: () => '2000-01-01T00:00:00.000Z' });
    if (result.status === 'proposed') {
      const { calls, turns, spent_micros } = result;
      await finishProposed({ out: { result, log, runs: [{ path }] }, sim, clock, world, key,
        controlsFor: () => NO_CONTROLS, fields: { calls, turns, spent_micros } });
    }
    if (replies.size || !bytes.equals(readFileSync(path))) throw new Error(`replay_mismatch: ${header.run_id} unconsumed events or different file bytes`);
    return { status: changed ? 'harness_changed' : 'reproduced', head: writer.head };
  } catch (error) {
    if (changed && failure) return { status: 'harness_changed', detail: failure.message };
    throw failure ?? error;
  } finally {
    if (writer && !writer.closed) closeSync(writer.fd);
    sim?.close();
    budget?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
