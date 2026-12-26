import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { billedFromAllTime, planCorrection, settleCorrection, unsettled15Nov } from '../e1/correction.mjs';
import { catalogMatchesCard, loadPriceCard, reserveMicros, settleMicros } from '../e1/price-card.mjs';
import { checkCatalog, ledgerAttempt, sendE1 } from '../e1/provider.mjs';
import { e1Request, extendsPrefix } from '../e1/request.mjs';

const card = loadPriceCard('deepseek-v4.1-flash-1017');
const key = 'test-key-not-real-0123456789';
const catalogEntry = { id: card.model, context_length: 1048576,
  pricing: { prompt: '0.0000003', completion: '0.0000012', input_cache_read: '0.000000006' } };

function ledger(t, ceilingMicros = 25000000) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-provider-'));
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), ceilingMicros);
  t.after(() => { budget.close(); rmSync(dir, { recursive: true, force: true }); });
  return budget;
}
const reply = (status, payload, headers = {}) => new Response(typeof payload === 'string' ? payload : JSON.stringify(payload),
  { status, headers });
// Usage a short test request can really have: no more prompt tokens than its bytes, so it fits the reservation.
const answer = (usage = { prompt_tokens: 300, completion_tokens: 8000, total_tokens: 8300,
  prompt_tokens_details: { cached_tokens: 200 }, completion_tokens_details: { reasoning_tokens: 3000 } }) => ({
  id: 'req-1', model: card.model, usage,
  choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
    tool_calls: [{ id: 'c1', type: 'function', function: { name: 'store_revenue', arguments: '{}' } }] } }],
});
const tools = [{ type: 'function', function: { name: 'store_revenue', parameters: { type: 'object', properties: {} } } }];
const body = history => e1Request({ card, system: 'You investigate revenue dips.', tools,
  trigger: { now: '2026-11-26T10:00Z', dropPct: 31 }, history });

test('the three price cards load, and cached input settles at the cached rate', () => {
  assert.deepEqual(['glm-5.3-flash', 'glm-5.3'].map(id => loadPriceCard(id).model), ['zai-org/GLM-5.3-Flash', 'zai-org/GLM-5.3']);
  // 50,000 uncached x $0.30 + 140,000 cached x $0.006 + 8,000 out x $1.20, per million tokens.
  assert.equal(settleMicros(card, { inputTokens: 190000, cachedTokens: 140000, outputTokens: 8000 }), 15000 + 840 + 9600);
  assert.equal(settleMicros(card, { inputTokens: 190000, cachedTokens: 0, outputTokens: 8000 }), 57000 + 9600);
  assert.throws(() => settleMicros(card, { inputTokens: 10, cachedTokens: 11, outputTokens: 0 }), /invalid_usage/);
});

test('a reservation assumes nothing is cached: a 300k-byte send with an 8,192 cap reserves about $0.10', () => {
  assert.equal(reserveMicros(card, 300000, 8192), 99831);
});

test('the catalog must match the price card before any paid request', async () => {
  assert.ok(catalogMatchesCard(card, catalogEntry));
  assert.ok(!catalogMatchesCard(card, { ...catalogEntry, pricing: { ...catalogEntry.pricing, input_cache_read: '0.00000003' } }));
  assert.ok(!catalogMatchesCard(card, { ...catalogEntry, pricing: { ...catalogEntry.pricing, request: '0.001' } }));
  const methods = [];
  const fetchImpl = async (_, init) => { methods.push(init.method);
    return reply(200, { data: [{ ...catalogEntry, pricing: { ...catalogEntry.pricing, prompt: '0.0000004' } }] }); };
  await assert.rejects(checkCatalog({ card, key, fetchImpl }), /nebius_catalog_or_price_changed/);
  assert.deepEqual(methods, ['GET']);
});

test('each send repeats the previous prompt byte for byte, so the prefix can be cached', () => {
  const turn = n => [{ role: 'assistant', content: null, tool_calls: [{ id: `c${n}`, type: 'function',
    function: { name: 'store_revenue', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: `c${n}`, content: JSON.stringify({ result: { n }, as_of: `T${n}`, calls_left: 30 - n }) }];
  const sends = [body([]), body(turn(1)), body([...turn(1), ...turn(2)])];
  assert.ok(extendsPrefix(sends[0], sends[1]) && extendsPrefix(sends[1], sends[2]));
  // The failure this guards: a per-turn value in the system prompt breaks the prefix from the first byte.
  const moving = n => ({ ...sends[n], messages: [{ role: 'system', content: `calls_left ${30 - n}` }, ...sends[n].messages.slice(1)] });
  assert.ok(!extendsPrefix(moving(0), moving(1)));
});

test('a send reserves the worst case, logs the answer, then settles it with cached tokens', async t => {
  const budget = ledger(t); budget.claim('run-a', 'nebius');
  let usedWhenPersisted;
  const result = await sendE1({ body: body([]), card, key, budget, runId: 'run-a', send: 1,
    persist: async () => { usedWhenPersisted = budget.usedMicros(); }, fetchImpl: async () => reply(200, answer()) });
  assert.equal(usedWhenPersisted, result.attempts[0].reservedMicros);
  // 100 uncached x $0.30 + 200 cached x $0.006 + 8,000 out x $1.20 per million = 9,631.2, rounded up.
  assert.equal(budget.usedMicros(), 9632);
  assert.deepEqual(result.usage, { inputTokens: 300, cachedTokens: 200, outputTokens: 8000, reasoningTokens: 3000 });
  assert.equal(result.message.tool_calls[0].function.name, 'store_revenue');
});

test('a 429 is retried after its backoff, and the unanswered attempt keeps its reservation', async t => {
  const budget = ledger(t); budget.claim('run-b', 'nebius');
  const waits = [], statuses = [429, 200];
  const result = await sendE1({ body: body([]), card, key, budget, runId: 'run-b', send: 2, wait: async ms => { waits.push(ms); },
    fetchImpl: async () => { const status = statuses.shift();
      return status === 200 ? reply(200, answer()) : reply(429, '{"error":"slow down"}', { 'retry-after': '3' }); } });
  assert.deepEqual(waits, [3000]);
  assert.equal(result.attempts[0].backoffMs, 3000);
  const rows = budget.db.prepare('SELECT attempt, reserved, accounted FROM sends ORDER BY attempt').all().map(row => ({ ...row }));
  assert.deepEqual(rows.map(row => [row.attempt, row.accounted]), [[ledgerAttempt(2, 1), null], [ledgerAttempt(2, 2), 9632]]);
});

test('a 529 ("System is overloaded") is retried like a 503: answered on the next attempt, or failed after three', async t => {
  const budget = ledger(t); budget.claim('run-529', 'nebius');
  const overloaded = () => reply(529, '{"error":{"message":"System is overloaded"}}');
  const statuses = [529, 200], waits = [];
  const result = await sendE1({ body: body([]), card, key, budget, runId: 'run-529', send: 1, wait: async ms => { waits.push(ms); },
    fetchImpl: async () => statuses.shift() === 200 ? reply(200, answer()) : overloaded() });
  assert.deepEqual(result.attempts.map(a => [a.httpStatus, a.backoffMs]), [[529, 1000], [200, undefined]]);
  assert.deepEqual(waits, [1000]);
  let calls = 0;
  const error = await sendE1({ body: body([]), card, key, budget, runId: 'run-529', send: 2, wait: async () => {},
    fetchImpl: async () => { calls++; return overloaded(); } }).catch(caught => caught);
  assert.equal(error.message, 'provider_http_failure');
  assert.equal(calls, 3);
  assert.deepEqual(error.attempts.map(a => a.httpStatus), [529, 529, 529]);
  const rows = budget.db.prepare('SELECT attempt, accounted FROM sends ORDER BY attempt').all().map(row => [row.attempt, row.accounted]);
  // Only the one answered attempt settles; every 529 keeps its reservation, as a 503 does.
  assert.deepEqual(rows, [[ledgerAttempt(1, 1), null], [ledgerAttempt(1, 2), 9632],
    [ledgerAttempt(2, 1), null], [ledgerAttempt(2, 2), null], [ledgerAttempt(2, 3), null]]);
});

test('a provider error never carries the key, and a non-retryable status stops at once', async t => {
  const budget = ledger(t); budget.claim('run-c', 'nebius');
  let calls = 0;
  const error = await sendE1({ body: body([]), card, key, budget, runId: 'run-c', send: 1,
    fetchImpl: async () => { calls++; return reply(400, `{"error":"bad key ${key}"}`); } }).catch(caught => caught);
  assert.equal(error.message, 'provider_http_failure');
  assert.equal(calls, 1);
  assert.ok(error.attempts[0].error.includes('[REDACTED_API_KEY]') && !error.attempts[0].error.includes(key));
});

test('the 15 Nov correction settles both sends once, in one transaction', async t => {
  const budget = ledger(t);
  for (const send of unsettled15Nov) { budget.claim(send.run, 'nebius'); budget.reserve(send.run, send.attempt, 319488); }
  budget.claim('earlier', 'nebius'); budget.reserve('earlier', 1, 200000); budget.settle('earlier', 1, 105679);
  assert.equal(billedFromAllTime(budget, 120000), 120000 - 105679);
  assert.throws(() => planCorrection(budget, -1), /invalid_billed_amount/);
  assert.throws(() => settleCorrection(budget, 700000), /spend_accounting_mismatch/);
  assert.equal(budget.usedMicros(), 105679 + 2 * 319488, 'an amount above the reservations settles nothing');
  assert.deepEqual(settleCorrection(budget, 9001).map(send => send.settledMicros), [4501, 4500]);
  assert.equal(budget.usedMicros(), 105679 + 9001);
  assert.throws(() => settleCorrection(budget, 9001), /spend_accounting_mismatch/);
});

test('the all-time basis is refused while another Nebius send is unsettled', async t => {
  const budget = ledger(t);
  for (const send of unsettled15Nov) { budget.claim(send.run, 'nebius'); budget.reserve(send.run, send.attempt, 319488); }
  budget.claim('failed-attempt', 'nebius'); budget.reserve('failed-attempt', 1, 100000);
  assert.throws(() => billedFromAllTime(budget, 120000), /other_nebius_sends_unsettled/);
});

test('usage above the reservation voids the send before it is logged', async t => {
  const budget = ledger(t); budget.claim('run-d', 'nebius');
  let persisted = false;
  const huge = answer({ prompt_tokens: 900000, completion_tokens: 10, total_tokens: 900010 });
  const error = await sendE1({ body: body([]), card, key, budget, runId: 'run-d', send: 1,
    persist: async () => { persisted = true; }, fetchImpl: async () => reply(200, huge) }).catch(caught => caught);
  assert.equal(error.message, 'reservation_bound_broken');
  assert.equal(error.result.usage.inputTokens, 900000);
  assert.ok(!persisted);
  assert.equal(budget.usedMicros(), error.attempts[0].reservedMicros);
});

test('a refused answer keeps its text, odd Retry-After values fall back, oversized bodies stop', async t => {
  const budget = ledger(t); budget.claim('run-e', 'nebius');
  const filtered = answer(); filtered.choices[0].finish_reason = 'content_filter';
  const refused = await sendE1({ body: body([]), card, key, budget, runId: 'run-e', send: 1,
    fetchImpl: async () => reply(200, filtered) }).catch(caught => caught);
  assert.equal(refused.message, 'incomplete_provider_output');
  assert.match(refused.attempts[0].error, /content_filter/);
  const waits = [], statuses = [503, 503, 200];
  await sendE1({ body: body([]), card, key, budget, runId: 'run-e', send: 2, wait: async ms => { waits.push(ms); },
    fetchImpl: async () => { const status = statuses.shift();
      return status === 200 ? reply(200, answer()) : reply(status, '{}', { 'retry-after': status === 503 && waits.length ? 'soon' : '-5' }); } });
  assert.deepEqual(waits, [1000, 2000]);
  const big = await sendE1({ body: body([]), card, key, budget, runId: 'run-e', send: 3,
    fetchImpl: async () => reply(200, 'x'.repeat(1000001)) }).catch(caught => caught);
  assert.equal(big.message, 'provider_response_size_limit');
  assert.throws(() => ledgerAttempt(0, 1), /invalid_ledger_attempt/);
  assert.throws(() => ledgerAttempt(1, 4), /invalid_ledger_attempt/);
});

test('a key spelled with JSON escapes is still caught, before the run log sees it', async t => {
  const budget = ledger(t); budget.claim('run-f', 'nebius');
  const escaped = `\\u${key.charCodeAt(0).toString(16).padStart(4, '0')}${key.slice(1)}`;
  const echoed = answer(); echoed.choices[0].message.content = 'KEY';
  let persisted = false;
  const error = await sendE1({ body: body([]), card, key, budget, runId: 'run-f', send: 1, persist: async () => { persisted = true; },
    fetchImpl: async () => reply(200, JSON.stringify(echoed).replace('KEY', escaped)) }).catch(caught => caught);
  assert.equal(error.message, 'provider_secret_echo');
  assert.ok(!persisted);
  const failed = await sendE1({ body: body([]), card, key, budget, runId: 'run-f', send: 2,
    fetchImpl: async () => reply(400, `{"error":"bad key ${escaped}"}`) }).catch(caught => caught);
  assert.ok(failed.attempts[0].error.includes('[REDACTED_API_KEY]') && !failed.attempts[0].error.includes(key));
});

// A provider that never answers: it holds the request until its signal aborts it, as fetch does. The timer keeps the
// process alive, since AbortSignal's own do not.
const silent = (_, { signal }) => new Promise((_, reject) => {
  const alive = setTimeout(() => {}, 5000);
  signal.addEventListener('abort', () => { clearTimeout(alive); reject(signal.reason); }, { once: true });
});

test('a slow attempt is tried again on a timer of its own, and keeps its reservation', async t => {
  const budget = ledger(t); budget.claim('run-slow', 'nebius');
  const waits = [], signals = [];
  const result = await sendE1({ body: body([]), card, key, budget, runId: 'run-slow', send: 1, timeoutMs: 30,
    wait: async ms => { waits.push(ms); }, fetchImpl: async (url, init) => {
      signals.push(init.signal);
      return signals.length < 3 ? silent(url, init) : reply(200, answer());
    } });
  assert.deepEqual(waits, [1000, 2000]);
  assert.equal(new Set(signals).size, 3, 'no attempt inherits a timer another attempt used up');
  assert.deepEqual(result.attempts.map(a => [a.httpStatus, a.error]), [[undefined, 'request_timeout'], [undefined, 'request_timeout'], [200, undefined]]);
  assert.ok(result.attempts.slice(0, 2).every(a => a.timedOutMs >= 25) && result.attempts[2].timedOutMs === undefined);
  const rows = budget.db.prepare('SELECT attempt, accounted FROM sends ORDER BY attempt').all().map(row => [row.attempt, row.accounted]);
  assert.deepEqual(rows, [[ledgerAttempt(1, 1), null], [ledgerAttempt(1, 2), null], [ledgerAttempt(1, 3), 9632]]);
});

test('three slow attempts fail the send as request_timeout; so does a body that stalls after its headers', async t => {
  const budget = ledger(t); budget.claim('run-dead', 'nebius');
  let calls = 0;
  const stalled = (_, { signal }, status = 200) => new Response(new ReadableStream({ start(controller) {
    signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
  } }), { status });
  const alive = setTimeout(() => {}, 5000);
  t.after(() => clearTimeout(alive));
  const error = await sendE1({ body: body([]), card, key, budget, runId: 'run-dead', send: 1, timeoutMs: 20, wait: async () => {},
    fetchImpl: async (url, init) => { calls++; return calls === 1 ? stalled(url, init) : silent(url, init); } }).catch(caught => caught);
  assert.equal(error.message, 'request_timeout');
  assert.equal(calls, 3);
  assert.deepEqual(error.attempts.map(a => [a.httpStatus, a.error]),
    [[200, 'request_timeout'], [undefined, 'request_timeout'], [undefined, 'request_timeout']]);
  const refused = await sendE1({ body: body([]), card, key, budget, runId: 'run-dead', send: 2, timeoutMs: 20, wait: async () => {},
    fetchImpl: async (url, init) => stalled(url, init, 401) }).catch(caught => caught);
  assert.deepEqual([refused.message, refused.attempts.length], ['provider_http_failure', 1], 'a refusal that stalls is not retried');
});

test('the deadline bounds the whole send: no attempt or backoff outlives it', async t => {
  const budget = ledger(t); budget.claim('run-late', 'nebius');
  let calls = 0;
  const send = (n, over) => sendE1({ body: body([]), card, key, budget, runId: 'run-late', send: n, timeoutMs: 5000, deadlineMs: 40.5,
    fetchImpl: async (url, init) => { calls++; return silent(url, init); }, ...over }).catch(caught => caught);
  assert.equal((await send(1)).message, 'request_timeout');
  assert.equal(calls, 1, 'the deadline cut the first attempt and left no time for another');
  const alive = setTimeout(() => {}, 5000);
  t.after(() => clearTimeout(alive));
  calls = 0;
  const waiting = await send(2, { fetchImpl: async () => { calls++; return reply(503, '{}', { 'retry-after': '20' }); } });
  assert.equal(waiting.message, 'request_timeout');
  assert.equal(calls, 1);
  assert.equal(waiting.attempts[0].httpStatus, 503);
});
