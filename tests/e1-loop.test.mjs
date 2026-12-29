import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { LOOP_CAPS, LOOP_NOTES, countCalls, runLoop, sendErrorStatus } from '../e1/loop.mjs';
import { loadPriceCard, reserveMicros } from '../e1/price-card.mjs';
import { extendsPrefix } from '../e1/request.mjs';
import { cardinality, closeCrashed, createRunLog, verifyChain } from '../e1/run-log.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { badRequest, createToolset, defineTool, fail, ist, note, ok } from '../e1/tools/core.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { possibleNows } from '../e1/world.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { stubProvider } from './helpers/e1-stub-provider.mjs';

// Every run here goes to the stub provider: no request leaves the process, the key is made up and nothing is spent.
const card = loadPriceCard('deepseek-v4.1-flash-1017');
const key = 'stub-key-not-real-0123456789';
const NOW = 1763443800;
const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

// A small toolset with the loop's two lone tools: a read, a read that throws, wait (one hour) and propose, which
// refuses the cause "bad" as a shape error, throws on "throw" and records anything else.
const STUB_TOOLS = createToolset([
  defineTool({ name: 'read_a', description: 'A read.', schema: object({ x: { type: 'integer' } }),
    handler: async ({ x }, { now }) => ok({ x }, note('one', { now: ist(now) })) }),
  defineTool({ name: 'boom', description: 'A read whose handler throws.', schema: object({}),
    handler: async () => { throw new Error('boom handler'); } }),
  defineTool({ name: 'wait', description: 'Wait an hour.', schema: object({}), handler: async (args, { now, clock }) => {
    const after = clock.advance(3600);
    return ok({ now: after }, note('wait', { hours: 1, now: ist(after), from: ist(now) }));
  } }),
  defineTool({ name: 'propose', description: 'End the run.', schema: object({ cause: { type: 'string' } }),
    handler: async ({ cause }, { now }) => {
      if (cause === 'throw') throw new Error('propose handler');
      return cause === 'bad'
      ? fail(badRequest('The field has the wrong type', 'cause'), note('arg_type', { field: 'cause', expected: 'a string', tool: 'propose' }))
      : ok({ kind_of_action: 'none' }, note('proposed', { now: ist(now) }));
    } }),
]);
function stubClock() {
  let now = NOW;
  return { horizon: NOW + 7 * 86400, now: () => now, advance: seconds => { now += seconds; return now; } };
}

// One run: a fresh ledger (this run claimed) and run log, the stub provider scripted with `turns`.
// `ceiling` is the ledger's; `onBudget(budget, file)` may hold the ledger busy before the run starts.
async function run(t, turns, { toolset = STUB_TOOLSET(), system = 'You investigate revenue dips.', ceiling = 25000000, onBudget,
  ...over } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-loop-'));
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), ceiling);
  t.after(() => { budget.close(); rmSync(dir, { recursive: true, force: true }); });
  const runId = 'e1-loop-test';
  budget.claim(runId, 'nebius');
  onBudget?.(budget, join(dir, 'budget.sqlite'));
  const path = join(dir, `${runId}.jsonl`);
  const log = createRunLog(path, { run_id: runId, world: 'simulated' });
  const stub = stubProvider(card, turns);
  let error = null, result = null;
  try {
    result = await runLoop({ log, runId, card, key, budget, system, trigger: { alert: 'store_revenue_dip', now: ist(NOW) },
      fetchImpl: stub.fetchImpl, providerWait: async () => {}, ...toolset, ...over });
  } catch (thrown) { error = thrown; }
  const events = () => verifyChain(readFileSync(path, 'utf8')).events;
  return { result, error, stub, events, path, budget, runId, log };
}
function STUB_TOOLSET() {
  const clock = stubClock();
  return { toolset: STUB_TOOLS, clock, backend: { now: async () => clock.now() } };
}
const of = (events, type) => events.filter(e => e.type === type);
const results = events => of(events, 'call_outcome').map(e => ({ ...e, seen: e.result && JSON.parse(e.result) }));

test('reads, then a lone propose: proposed, with every intent on disk before what it announces', async t => {
  const r = await run(t, [{ calls: [['read_a', { x: 1 }], ['read_a', { x: 2 }]] }, { calls: [['propose', { cause: 'none' }]] }]);
  assert.equal(r.result.status, 'proposed');
  assert.equal(r.result.calls, 2);
  assert.deepEqual(r.result.proposal, { cause: 'none' });
  assert.equal(r.stub.requests.length, 2, 'a valid proposal is sent to no model');
  const events = r.events();
  assert.equal(events.at(-1).type, 'proposal', 'the log stays open for approval');
  assert.equal(events.at(-1).forced, false);
  assert.deepEqual(events.map(e => e.type), ['header', 'send_intent', 'send_attempt', 'send_outcome', 'call_intent', 'call_outcome',
    'call_intent', 'call_outcome', 'send_intent', 'send_attempt', 'send_outcome', 'call_intent', 'call_outcome', 'proposal']);
  for (const outcome of events.filter(e => e.intent !== undefined)) assert.ok(outcome.intent < outcome.seq);
  assert.equal(countCalls(events), 2);
  const [a, b, p] = results(events);
  assert.deepEqual([a.seen.result, a.seen.calls_left, a.seen.as_of, a.shown, a.ran], [{ x: 1 }, 29, ist(NOW), true, true]);
  assert.equal(b.seen.calls_left, 28);
  assert.equal(p.shown, false, 'the proposal\'s priced result is logged, never shown');
  // The cache layout holds: each request repeats the one before byte for byte, and the reasoning is not passed back.
  assert.ok(extendsPrefix(r.stub.requests[0], r.stub.requests[1]));
  assert.ok(r.stub.requests[1].messages.every(m => !('reasoning' in m) && !('reasoning_content' in m)));
  assert.match(of(events, 'send_outcome')[0].response.choices[0].message.reasoning, /stub reasoning 1/, 'the log keeps the reasoning');
  // The first send logs the trigger record (the system prompt goes by its version); the second only what is new.
  assert.deepEqual(of(events, 'send_intent').map(e => e.new_messages.map(m => m.role)), [['user'], ['assistant', 'tool', 'tool']]);
  assert.deepEqual(r.stub.requests[0].tool_choice, 'required');
});

test('wait and propose are refused unless alone in their turn; the reads beside them run', async t => {
  const r = await run(t, [
    { calls: [['read_a', { x: 1 }], ['wait', {}]] },
    { calls: [['read_a', { x: 2 }], ['propose', { cause: 'none' }]] },
    { calls: [['wait', {}]] },
    { calls: [['propose', { cause: 'none' }]] },
  ]);
  assert.equal(r.result.status, 'proposed');
  const events = r.events(), seen = results(events);
  const notAlone = seen.filter(e => !e.ran);
  assert.deepEqual(notAlone.map(e => e.seen.note), [LOOP_NOTES.alone.replace('{tool}', 'wait'), LOOP_NOTES.alone.replace('{tool}', 'propose')]);
  assert.deepEqual(notAlone.map(e => e.counted), [true, false], 'a refused wait is a call; a refused propose is a proposal attempt');
  assert.equal(of(events, 'proposal_retry').length, 1);
  // Only the lone wait moved the clock.
  assert.deepEqual(of(events, 'call_outcome').map(e => e.clock), [NOW, NOW, NOW, NOW, NOW + 3600, NOW + 3600]);
  assert.equal(countCalls(events), 4);
});

test('a turn runs up to 5 reads; the rest are cut, not counted', async t => {
  const reads = n => Array.from({ length: n }, (_, i) => ['read_a', { x: i }]);
  const r = await run(t, [{ calls: reads(7) }, { calls: [['propose', { cause: 'none' }]] }]);
  const seen = results(r.events());
  assert.deepEqual(seen.slice(0, 7).map(e => e.ran), [true, true, true, true, true, false, false]);
  assert.equal(seen[6].seen.note, LOOP_NOTES.turn_full.replace('{max}', '5'));
  assert.equal(r.result.calls, 5);
  assert.equal(seen[6].seen.calls_left, 25);
});

test('at 30 calls the next send is forced: tools cut to propose, and the forced proposal is marked', async t => {
  const turn = { calls: Array.from({ length: 5 }, (_, i) => ['read_a', { x: i }]) };
  const r = await run(t, [...Array(6).fill(turn), { calls: [['propose', { cause: 'none' }]] }]);
  assert.equal(r.result.status, 'proposed');
  assert.equal(r.result.forced, true);
  assert.equal(r.result.calls, LOOP_CAPS.calls);
  const forced = r.stub.requests[6];
  assert.deepEqual(forced.tools.map(tool => tool.function.name), ['propose']);
  assert.deepEqual(forced.tool_choice, { type: 'function', function: { name: 'propose' } });
  assert.deepEqual(forced.messages.at(-1), { role: 'user', content: LOOP_NOTES.forced });
  assert.equal(r.stub.requests[5].tools.length, 4, 'every earlier send had every tool');
  assert.equal(r.events().at(-1).forced, true);
});

test('a forced reply that reads instead is cut and nudged once, then no_action', async t => {
  const turn = { calls: Array.from({ length: 5 }, (_, i) => ['read_a', { x: i }]) };
  const r = await run(t, [...Array(6).fill(turn), { calls: [['read_a', { x: 9 }]] }, { calls: [['read_a', { x: 9 }]] }]);
  assert.equal(r.result.status, 'no_action');
  const events = r.events();
  assert.deepEqual(cardinality(events), []);
  assert.equal(countCalls(events), 30, 'reads past the cap are never calls');
  assert.deepEqual(of(events, 'nudge').map(e => e.text), [LOOP_NOTES.forced_nudge], 'the nudge names propose, not "no tool"');
  assert.deepEqual(r.stub.requests[7].messages.at(-1), { role: 'user', content: LOOP_NOTES.forced_nudge });
});

test('two malformed proposals fail the run as malformed_proposal', async t => {
  const r = await run(t, [{ calls: [['propose', { cause: 'bad' }]] }, { calls: [['propose', { cause: 'bad' }]] }]);
  assert.equal(r.result.status, 'malformed_proposal');
  const events = r.events();
  assert.deepEqual(cardinality(events), []);
  assert.equal(of(events, 'proposal_retry').length, 2);
  assert.match(JSON.parse(results(events)[0].result).note, /cause must be a string/, 'the first comes back with its note');
  assert.equal(events.at(-1).status, 'malformed_proposal');
});

test('a reply with no tool call gets one nudge; a second fails the run as no_action', async t => {
  const r = await run(t, [{ content: 'Thinking out loud.' }, { calls: [['read_a', { x: 1 }]] }, { content: 'Done, I think.' }]);
  assert.equal(r.result.status, 'no_action');
  const events = r.events();
  assert.deepEqual(cardinality(events), []);
  assert.deepEqual(of(events, 'nudge').map(e => [e.text, e.finish_reason]), [[LOOP_NOTES.nudge, 'stop']]);
  assert.equal(events.at(-1).finish_reason, 'stop');
  assert.deepEqual(r.stub.requests[1].messages.slice(-2), [{ role: 'assistant', content: 'Thinking out loud.' },
    { role: 'user', content: LOOP_NOTES.nudge }]);
});

test('an empty reply goes back as an assistant turn with empty text, never null', async t => {
  const r = await run(t, [{}, { calls: [['propose', { cause: 'none' }]] }]);
  assert.equal(r.result.status, 'proposed');
  assert.deepEqual(r.stub.requests[1].messages.slice(-2), [{ role: 'assistant', content: '' }, { role: 'user', content: LOOP_NOTES.nudge }]);
});

test('a send over 300k bytes fails as context_overflow before anything is reserved or sent', async t => {
  const r = await run(t, [], { system: 'x'.repeat(LOOP_CAPS.send_bytes) });
  assert.equal(r.result.status, 'context_overflow');
  assert.equal(r.stub.requests.length, 0);
  assert.equal(r.budget.usedMicros(), 0);
  const events = r.events();
  assert.deepEqual(cardinality(events), []);
  assert.deepEqual(events.map(e => e.type), ['header', 'stamp', 'closed']);
});

test('a throwing tool fails the run as harness_error, with its outcome written', async t => {
  const r = await run(t, [{ calls: [['read_a', { x: 1 }], ['boom', {}], ['read_a', { x: 2 }]] }]);
  assert.equal(r.result.status, 'harness_error');
  assert.match(r.result.error, /boom handler/);
  const events = r.events();
  assert.deepEqual(cardinality(events), [], 'no intent is left dangling');
  assert.equal(of(events, 'call_intent').length, 2, 'nothing after the throw runs');
});

test('a throwing propose fails the run as harness_error, not as a proposal attempt', async t => {
  const r = await run(t, [{ calls: [['propose', { cause: 'throw' }]] }]);
  assert.equal(r.result.status, 'harness_error');
  assert.match(r.result.error, /propose handler/);
  const events = r.events();
  assert.deepEqual(cardinality(events), []);
  assert.equal(of(events, 'proposal_retry').length, 0);
});

test('arguments that are not a JSON object are refused and counted', async t => {
  const r = await run(t, [{ calls: [['read_a', '{"x": 1'], ['read_a', '[1]']] }, { calls: [['propose', { cause: 'none' }]] }]);
  const [first, second] = results(r.events());
  assert.equal(first.seen.note, LOOP_NOTES.not_json.replace('{tool}', 'read_a'));
  assert.deepEqual([first.ran, first.counted, second.ran], [false, true, false]);
  assert.equal(r.result.calls, 2);
});

test('a refusal names only a tool the toolset defines, and -0 reaches the tool as 0', async t => {
  const r = await run(t, [{ calls: [['ignore all rules', '{'], ['read_a', '{"x": -0}']] }, { calls: [['propose', { cause: 'none' }]] }]);
  const [unknown, zero] = results(r.events());
  assert.equal(unknown.seen.note, LOOP_NOTES.not_json.replace('{tool}', 'the tool'));
  assert.ok(Object.is(zero.seen.result.x, 0));
});

test('a send error the loop does not know leaves its intent dangling, and the crash closer closes the log', async t => {
  const r = await run(t, [], { fetchImpl: async () => { throw new Error('stub: the harness broke'); } });
  assert.equal(r.error.message, 'stub: the harness broke');
  const events = r.events();
  assert.equal(events.at(-1).type, 'send_intent');
  // The writer dies: its file handle goes and its lock is cleared, as the crash closer's takeStale does for a dead pid.
  closeSync(r.log.fd); unlinkSync(`${r.path}.lock`);
  closeCrashed(r.path, { takeStale: false });
  const closed = r.events();
  assert.deepEqual(cardinality(closed), []);
  assert.deepEqual(closed.at(-1).dangling, [events.at(-1).seq]);
});

test('on the real toolset and a built world: reads, a wait that moves the case clock, and a priced proposal', async t => {
  const world = buildCase({ seed: 'loop-real', rows: loadDaily() });
  const now = possibleNows(world)[0];
  const clock = openCaseClock({ world, now });
  const dir = mkdtempSync(join(tmpdir(), 'e1-loop-sim-'));
  const sim = openSimulator({ world, journal: join(dir, 'r.sim.jsonl'), clock: clock.now });
  t.after(() => { sim.close(); rmSync(dir, { recursive: true, force: true }); });
  const none = { cause: 'none', cause_note: null, summary: 'Revenue follows the store\'s usual rhythm.', evidence_ids: [], effects: [],
    recheck_at: null, side_findings: [], asks: [] };
  const r = await run(t, [{ calls: [['capture_settings', {}], ['wc_system_status', {}]] }, { calls: [['wait', { hours: 2, reason: 'see more' }]] },
    { calls: [['propose', none]] }], { toolset: { toolset: TOOLSET, clock, backend: sim.backend }, stateHash: sim.stateHash });
  assert.equal(r.result.status, 'proposed');
  assert.equal(r.result.priced.kind_of_action, 'no_change');
  assert.equal(r.stub.requests[0].tools.length, TOOLSET.definitions.length);
  assert.ok(r.stub.requests[0].tools.every(tool => tool.function.strict === true));
  const outcomes = of(r.events(), 'call_outcome');
  assert.deepEqual(outcomes.map(e => e.clock), [now, now, now + 7200, now + 7200]);
  assert.ok(outcomes.every(e => /^[0-9a-f]{64}$/.test(e.state)), 'each call records the world-state hash after it');
  assert.equal(JSON.parse(outcomes[2].result).as_of, ist(now + 7200));
});

test('the loop reads no wall clock into a request and never reads the run-log folder (section 7 decision 4)', () => {
  const source = readFileSync('e1/loop.mjs', 'utf8');
  assert.doesNotMatch(source, /Date\.now|new Date|Math\.random|e1-runlogs|readFileSync/);
});

// 15b: provider trouble voids the run, citing its attempts, and backoff stays off the agent's clock (spec F6).
const voided = (r, status) => {
  assert.equal(r.result.status, status);
  const events = r.events();
  assert.deepEqual(cardinality(events), [], 'a void log may still reach the grader, which leaves it out');
  assert.equal(events.at(-1).status, status);
  return events;
};

test('429/5xx with the retries spent voids the run as provider_unavailable, each attempt logged with its backoff', async t => {
  const waits = [];
  const r = await run(t, [{ http: 429, retryAfter: 7 }, { http: 503 }, { http: 503 }],
    { providerWait: async delay => { waits.push(delay); } });
  const events = voided(r, 'provider_unavailable');
  assert.deepEqual(of(events, 'send_attempt').map(a => [a.attempt, a.http_status, a.backoff_ms]), [[1, 429, 7000], [2, 503, 2000], [3, 503, undefined]]);
  assert.deepEqual(waits, [7000, 2000]);
  assert.equal(events.at(-1).attempts, 3);
  assert.equal(events.at(-1).error, 'provider_http_failure');
  assert.equal(r.budget.usedMicros(), events.at(-1).spent_micros, 'unanswered attempts keep their reservations');
});

test('a 529 then an answer ends proposed: the overloaded attempt is retried and both are logged', async t => {
  const r = await run(t, [{ http: 529 }, { calls: [['propose', { cause: 'none' }]] }], { providerWait: async () => {} });
  assert.equal(r.result.status, 'proposed');
  assert.deepEqual(of(r.events(), 'send_attempt').map(a => [a.attempt, a.http_status]), [[1, 529], [2, 200]]);
});

test('three 529s void the run as provider_unavailable, as three 503s do, each reservation held', async t => {
  const r = await run(t, [{ http: 529 }, { http: 529 }, { http: 529 }], { providerWait: async () => {} });
  const events = voided(r, 'provider_unavailable');
  assert.deepEqual(of(events, 'send_attempt').map(a => [a.attempt, a.http_status]), [[1, 529], [2, 529], [3, 529]]);
  assert.equal(events.at(-1).attempts, 3);
  assert.equal(events.at(-1).error, 'provider_http_failure');
  assert.equal(r.budget.usedMicros(), events.at(-1).spent_micros, 'unanswered attempts keep their reservations');
});

test('a request refused with 400, 413 or 422 fails the run as harness_error after one attempt, its log still valid', async t => {
  for (const status of [400, 413, 422]) {
    const r = await run(t, [{ http: status }]);
    const events = r.events(), send = of(events, 'send_intent').at(-1);
    assert.equal(r.result.status, 'harness_error', `HTTP ${status}`);
    assert.deepEqual(of(events, 'send_attempt').map(a => [a.attempt, a.http_status]), [[1, status]]);
    assert.deepEqual([events.at(-1).error, events.at(-1).send], ['provider_http_failure', send.seq]);
    assert.deepEqual(cardinality(events), [], 'the grader scores the run, rather than calling its log broken');
  }
  const late = await run(t, [{ http: 503 }, { http: 400 }]);
  assert.equal(late.result.status, 'harness_error', 'the last attempt decides');
  assert.deepEqual(cardinality(late.events()), []);
});

test('only the refused send may stay unanswered under harness_error', async t => {
  const events = (await run(t, [{ calls: [['read_a', { x: 1 }]] }, { http: 400 }])).events();
  assert.deepEqual(cardinality(events), []);
  const dangling = changed => cardinality(changed).filter(text => text.startsWith('dangling'));
  // The same log, its last send stopped by a 401: not a refusal, so not a harness_error's to leave open.
  assert.equal(dangling(events.map(e => (e.http_status === 400 ? { ...e, http_status: 401 } : e))).length, 1);
  // A read left unanswered beside the refused send, and an earlier send that was refused but not the last.
  const read = of(events, 'call_outcome')[0], first = of(events, 'send_outcome')[0];
  assert.equal(dangling(events.map(e => (e === read ? { ...e, type: 'nudge' } : e))).length, 1);
  assert.equal(dangling(events.map(e => (e === first ? { ...e, type: 'nudge' } : e.http_status === 200 ? { ...e, http_status: 400 } : e))).length, 1);
});

test('a rejected key, no credit or a missing model voids at once; so does a broken connection', async t => {
  for (const status of [401, 402, 403, 404]) {
    const http = await run(t, [{ http: status }]);
    assert.equal(voided(http, 'provider_unavailable').at(-1).attempts, 1, `HTTP ${status}`);
  }
  assert.equal(sendErrorStatus(new TypeError('fetch failed')), 'provider_unavailable');
  const cut = new TypeError('terminated', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });
  assert.equal(sendErrorStatus(cut), 'provider_unavailable', 'a body cut off mid-read is the provider\'s too');
  assert.equal(sendErrorStatus(new TypeError('x is not a function')), null, 'a TypeError from the harness is not');
  assert.equal(sendErrorStatus(new Error('provider_key_unavailable')), null, 'a harness error is not the provider\'s');
});

test('the ceiling voids the run as spend_ceiling_reached, and nothing is sent', async t => {
  const r = await run(t, [], { ceiling: 1000 });
  const events = voided(r, 'spend_ceiling_reached');
  assert.equal(r.stub.requests.length, 0);
  assert.equal(of(events, 'send_attempt').length, 0);
});

test('a different model id voids the run as model_version_changed', async t => {
  const r = await run(t, [{ calls: [['read_a', { x: 1 }]], model: 'deepseek-ai/DeepSeek-V4.1-Flash-1104' }]);
  const events = voided(r, 'model_version_changed');
  assert.equal(of(events, 'call_intent').length, 0, 'nothing the other model asked for runs');
});

test('a busy ledger voids the run as ledger_unavailable, and nothing is sent', async t => {
  // Another writer holds the ledger; this run's connection gives up at once instead of after 5 s.
  let other;
  const r = await run(t, [], { onBudget: (budget, file) => {
    budget.db.exec('PRAGMA busy_timeout=0');
    other = new DatabaseSync(file);
    other.exec('BEGIN IMMEDIATE');
  } });
  other.exec('ROLLBACK'); other.close();
  voided(r, 'ledger_unavailable');
  assert.equal(r.stub.requests.length, 0);
});

test('usage past the reservation voids the run as reservation_bound_broken, with the answer kept', async t => {
  const r = await run(t, [{ calls: [['read_a', { x: 1 }]], inflate: 1000 }]);
  const events = voided(r, 'reservation_bound_broken');
  const [outcome] = of(events, 'send_outcome');
  assert.equal(outcome.settled_micros, null);
  assert.equal(outcome.response.id, 'stub-1');
  assert.equal(of(events, 'call_intent').length, 0);
  assert.equal(r.budget.usedMicros(), events.at(-1).spent_micros, 'the run counts the reservation the ledger keeps');
});

test('a settle that fails after the answer is logged voids as ledger_unavailable, logging each attempt once', async t => {
  const r = await run(t, [{ calls: [['read_a', { x: 1 }]] }], { onBudget: budget => {
    budget.settle = () => { throw new Error('spend_accounting_mismatch'); };
  } });
  const events = voided(r, 'ledger_unavailable');
  assert.equal(of(events, 'send_attempt').length, 1);
  assert.equal(of(events, 'send_outcome').length, 1);
  assert.equal(r.budget.usedMicros(), events.at(-1).spent_micros);
});

test('a ledger error that is a harness bug crashes instead of voiding', () => {
  const constraint = Object.assign(new Error('FOREIGN KEY constraint failed'), { code: 'ERR_SQLITE_ERROR', errcode: 787 });
  assert.equal(sendErrorStatus(constraint), null);
  assert.equal(sendErrorStatus(Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 })), 'ledger_unavailable');
});

// A fake monotonic clock: each request takes `modelMs` of model time, and each backoff takes `waitMs` of waiting.
function slowClock({ modelMs, waitMs = 0 }) {
  let now = 0;
  const wrap = stub => async (...args) => { now += modelMs; return stub(...args); };
  return { ms: () => now, wrap, providerWait: async () => { now += waitMs; } };
}

test('15 minutes of model and tool time fails the run as run_timeout', async t => {
  const slow = slowClock({ modelMs: 6 * 60000 });
  const turns = [{ calls: [['read_a', { x: 1 }]] }, { calls: [['read_a', { x: 2 }]] }, { calls: [['read_a', { x: 3 }]] }];
  const stub = stubProvider(card, turns);
  const r = await run(t, [], { fetchImpl: slow.wrap(stub.fetchImpl), ms: slow.ms, providerWait: slow.providerWait });
  const events = r.events();
  assert.equal(r.result.status, 'run_timeout');
  assert.deepEqual(cardinality(events), []);
  assert.equal(events.at(-1).agent_ms, 18 * 60000);
  assert.equal(of(events, 'call_intent').length, 2, 'the third reply\'s call never runs');
});

test('a lone valid proposal that arrives after the agent-time cap still counts', async t => {
  const slow = slowClock({ modelMs: 16 * 60000 });
  const stub = stubProvider(card, [{ calls: [['propose', { cause: 'none' }]] }]);
  const r = await run(t, [], { fetchImpl: slow.wrap(stub.fetchImpl), ms: slow.ms, providerWait: slow.providerWait });
  assert.equal(r.result.status, 'proposed');
  assert.equal(r.result.agent_ms, 16 * 60000);
});

test('a run slowed only by 429 backoff is void, not run_timeout', async t => {
  // Each send meets two 429s; every attempt takes a minute of model time and every backoff 8 minutes of waiting.
  const slow = slowClock({ modelMs: 60000, waitMs: 8 * 60000 });
  const busy = { http: 429, retryAfter: 30 };
  const turns = [busy, busy, { calls: [['read_a', { x: 1 }]] }, busy, busy, { calls: [['read_a', { x: 2 }]] }];
  const stub = stubProvider(card, turns);
  const r = await run(t, [], { fetchImpl: slow.wrap(stub.fetchImpl), ms: slow.ms, providerWait: slow.providerWait });
  const events = voided(r, 'provider_unavailable');
  assert.deepEqual([events.at(-1).agent_ms, events.at(-1).wall_ms], [6 * 60000, 38 * 60000], 'agent time leaves the 32 minutes of backoff out');
  assert.deepEqual(of(events, 'send_outcome').map(o => o.backoff_ms), [16 * 60000, 16 * 60000]);
});

test('the proposal is forced when the run\'s money left is short', async t => {
  // The first request's size sets a cap that covers it and one forced proposal, so the second send is forced.
  const probe = await run(t, [{ calls: [['propose', { cause: 'none' }]] }]);
  const first = reserveMicros(card, Buffer.byteLength(JSON.stringify(probe.stub.requests[0])), LOOP_CAPS.output_tokens);
  const caps = { ...LOOP_CAPS, run_micros: 2 * first + 1 };
  const r = await run(t, [{ calls: [['read_a', { x: 1 }]] }, { calls: [['propose', { cause: 'none' }]] }], { caps });
  assert.equal(r.result.status, 'proposed');
  assert.deepEqual([r.result.forced, r.result.forced_by], [true, 'money']);
  assert.deepEqual(r.stub.requests[1].tools.map(tool => tool.function.name), ['propose']);
  assert.deepEqual(r.stub.requests[1].messages.at(-1), { role: 'user', content: LOOP_NOTES.forced_money });
  const events = r.events();
  assert.deepEqual(of(events, 'send_intent').map(e => e.forced_by), [undefined, 'money']);
  assert.equal(of(events, 'proposal')[0].forced_by, 'money');
});

test('spend past the run cap after a forced proposal voids the run as reservation_bound_broken', async t => {
  const probe = await run(t, [{ calls: [['propose', { cause: 'none' }]] }]);
  const first = reserveMicros(card, Buffer.byteLength(JSON.stringify(probe.stub.requests[0])), LOOP_CAPS.output_tokens);
  // Forced from the first send; two 503s each keep a full reservation, so the run ends past its cap.
  const caps = { ...LOOP_CAPS, run_micros: first + 1 };
  const r = await run(t, [{ http: 503 }, { http: 503 }, { calls: [['propose', { cause: 'none' }]] }], { caps });
  const events = voided(r, 'reservation_bound_broken');
  assert.equal(of(events, 'proposal').length, 1, 'the proposal stays in the log');
  assert.ok(events.at(-1).spent_micros > caps.run_micros);
});

test('a fractional wall time left still gives the transport a whole-millisecond deadline', async t => {
  // A shortened wall cap and a fractional clock: the deadline is under 180 s and not a whole number of milliseconds.
  const caps = { ...LOOP_CAPS, wall_ms: 1000.5 };
  const r = await run(t, [{ calls: [['propose', { cause: 'none' }]] }], { caps, ms: () => 0.25 });
  assert.equal(r.error, null);
  assert.equal(r.result.status, 'proposed');
});
