import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { batchRunId } from '../e1/batch.mjs';
import { turnHistory } from '../e1/discovery-history.mjs';
import { historicalRequests } from '../e1/discovery-requests.mjs';
import { closeNotRun, createRunLog, sha256 } from '../e1/run-log.mjs';

const data = file => JSON.parse(readFileSync(new URL('../e1/' + file, import.meta.url), 'utf8'));
const tools = data('discovery-tools.json');
const trigger = { role: 'user', content: '{ "z": 2, "a": 1 }' };
const delta = [
  { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function',
    function: { name: 'fetch_all_payments', arguments: '{ "from": 1 }' } }] },
  { role: 'tool', tool_call_id: 't1', content: 'Paid ₹15 by person@example.org dev-12' },
  { role: 'user', content: 'Only propose now' },
];

function fixture(t, { v1 = false, promptV1 = v1, next = delta, change = () => {}, record } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'e1-requests-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const batch = v1 ? 'dev-1' : 'dev-2', system = data(promptV1 ? 'prompt-v1.json' : 'prompt-v3.json');
  const harness = v1 ? data('prompt-v1.json').harness_version : 'e143dcbebf9985523de2007d67480919c3e804b5a20a8e220929237373b92c6f';
  const model = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
  const pin = { batch, harness_version: harness, world_version: 'e1-world-14', repeats: 3,
    cases: Array.from({ length: 16 }, (_, i) => 'dev-' + String(i + 1).padStart(2, '0')),
    card: { model, checked: '2026-11-25', contextTokens: 1048576, id: 'deepseek-v4.1-flash-1017', provider: 'nebius',
      source: 'https://tokenfactory.nebius.com/api/public/models_info',
      usdPerMillion: { cachedInput: 0.006, input: 0.3, output: 1.2 } } };
  const run_id = batchRunId({ batch, harness, caseId: 'dev-01', repeat: 1 });
  const header = { batch, run_id, world: 'simulated', world_version: pin.world_version, harness_version: harness,
    attempt: 1, restart_of: null, case_id: 'dev-01', repeat: 1 };
  // Encode synthetic traffic before the log sorts keys. Neither a live prompt nor a provider is involved.
  const messages = [{ role: 'system', content: system.text }, trigger];
  const first = { model, temperature: 1, reasoning_effort: 'low', max_completion_tokens: 8192, stream: false,
    n: 1, store: false, tool_choice: 'required', tools, messages };
  const second = { ...first, tool_choice: { type: 'function', function: { name: 'propose' } },
    tools: [tools.at(-1)], messages: [...messages, ...next] };
  const intents = [first, second].map((body, i) => {
    const bytes = JSON.stringify(body);
    return { forced: !!i, request_sha256: sha256(bytes), request_bytes: Buffer.byteLength(bytes),
      new_messages: structuredClone(i ? next : [trigger]) };
  });
  change({ header, pin, intents });
  writeFileSync(join(folder, 'batch.json'), JSON.stringify(pin));
  const path = join(folder, 'attempt.jsonl'), log = createRunLog(path, header);
  if (record) record(log, intents, second);
  else {
    log.append('send_intent', intents[0]);
    log.append('send_outcome', { intent: 1, response: { reasoning_content: 'private reasoning' } });
    log.append('send_intent', intents[1]);
  }
  closeNotRun(log, 'crashed');
  return { source: { path, run_id: header.run_id, head: log.head }, first, second };
}

for (const v1 of [true, false]) test('rebuilds complete pre-mask bytes for ' + (v1 ? 'v1' : 'v3'), t => {
  const { source, first, second } = fixture(t, { v1 });
  const result = historicalRequests(source);
  assert.equal(result.status, 'verified');
  const [a, b] = result.requests;
  assert.equal(a.display, 'exact');
  assert.equal(JSON.stringify(a.body), JSON.stringify(first));
  assert.equal(a.body.tools.length, 21);
  assert.equal(b.status, 'verified_reconstruction');
  assert.equal(b.display, 'redacted');
  assert.equal(b.recorded.request_bytes, Buffer.byteLength(JSON.stringify(second)));
  assert.equal(b.recorded.request_sha256, sha256(JSON.stringify(second)));
  assert.equal(b.recorded.new_messages, 3);
  assert.deepEqual(b.body.tool_choice, second.tool_choice);
  assert.deepEqual(b.body.tools, second.tools);
  assert.deepEqual(b.body.messages[2], delta[0]);
  assert.match(b.body.messages[3].content, /\[case\]/);
  assert.doesNotMatch(JSON.stringify(result), /private reasoning|person@example|dev-12/);
});

test('never substitutes another known prompt or exposes a body that fails the leak check', t => {
  const wrong = fixture(t, { promptV1: true });
  assert.deepEqual(historicalRequests(wrong.source), { status: 'verification_failed' });
  const next = [{ role: 'user', content: 'Bearer fictional_token_for_testing' }];
  const result = historicalRequests(fixture(t, { next }).source);
  assert.equal(result.requests[1].status, 'verified_reconstruction');
  assert.equal(result.requests[1].display, 'unavailable');
  assert.equal(result.requests[1].body, null);
  assert.doesNotMatch(JSON.stringify(result), /fictional_token/);
});

test('rejects valid chains with altered evidence, including an independently wrong byte length or hash', t => {
  for (const change of [
    ({ intents }) => intents[1].request_bytes++,
    ({ intents }) => intents[1].request_sha256 = '0'.repeat(64),
    ({ intents }) => intents[0].new_messages[0].content = '{"a":1,"z":2}',
    ({ intents }) => intents[1].forced = false,
    ({ intents }) => intents[1].new_messages[1].content = 'different',
    ({ header }) => header.harness_version = '0'.repeat(64),
    ({ header }) => header.prompt_version = 'unknown',
    ({ header }) => header.masked = true,
    ({ header }) => header.repeat++,
    ({ pin }) => pin.card.checked = 'changed',
  ]) assert.deepEqual(historicalRequests(fixture(t, { change }).source), { status: 'verification_failed' });
});

test('unknown versions and missing inputs stay unavailable, changed or torn attempts fail closed', t => {
  const unknown = fixture(t, { change: ({ pin }) => pin.harness_version = '0'.repeat(64) });
  assert.deepEqual(historicalRequests(unknown.source), { status: 'unavailable' });
  const { source } = fixture(t);
  assert.deepEqual(historicalRequests({ ...source, path: source.path + '.missing' }), { status: 'unavailable' });
  for (const edit of [{ head: '0'.repeat(64) }, { run_id: 'another' }])
    assert.deepEqual(historicalRequests({ ...source, ...edit }), { status: 'verification_failed' });
  appendFileSync(source.path, '{');
  assert.deepEqual(historicalRequests(source), { status: 'verification_failed' });
});

const result = '{"email":"alex@example.org","status":"paid"}';
const reply = (log, intent) => log.append('send_outcome', { intent, response: {
  choices: [{ message: { content: null, reasoning_content: 'private reasoning' } }],
} });
function call(log, id, text, ran = true) {
  const { seq } = log.append('call_intent', { turn: 1, call_id: id, tool: 'fetch_all_payments' });
  log.append('call_outcome', { intent: seq, result: text, result_sha256: sha256(text), ran, shown: true });
}

function investigation(log, [first, second], end = 'reply') {
  log.append('send_intent', { ...first, turn: 1, send: 1 });
  log.append('send_attempt', { intent: 1, attempt: 1, http_status: 503, error: 'provider_http_failure' });
  log.append('send_attempt', { intent: 1, attempt: 2, http_status: 200 });
  reply(log, 1);
  call(log, 't1', result);
  if (end === 'before_send') return;
  const { seq } = log.append('send_intent', { ...second, turn: 2, send: 2, forced_by: 'calls' });
  if (end === 'reply') reply(log, seq);
}

const messages = [{ ...delta[0] }, { ...delta[1], content: result }, delta[2]];
test('delivery uses exact unmasked message bytes and ID, never the shown flag alone', t => {
  for (const [edit, end, expected] of [
    [{}, 'reply', 'included'], [{}, 'missing', 'included'], [{}, 'before_send', 'no_later_request'],
    [{ tool_call_id: 'different' }, 'reply', 'unmatched'],
    [{ content: result.replace('alex', 'anna') }, 'reply', 'unmatched'], // Identical masked text.
  ]) {
    const next = structuredClone(messages);
    Object.assign(next[1], edit);
    const { source } = fixture(t, { next, record: (log, intents) => investigation(log, intents, end) });
    const history = turnHistory(source);
    const [first, second] = history.attempts[0].invocations;
    assert.deepEqual(first.attempts.map(a => a.http_status), [503, 200]);
    assert.equal(first.attempts[0].error, 'provider_http_failure');
    const [c] = first.calls;
    assert.equal(c.returned, true);
    assert.equal(c.added_to_history, true);
    assert.equal(c.delivery, expected);
    assert.deepEqual(c.included_in, expected === 'included' ? [second.seq] : []);
    assert.deepEqual(c.replies, expected === 'included' && end === 'reply' ? [8] : []);
    if (second) assert.equal(second.forced_by, 'calls');
    if (end === 'missing') assert.equal(second.reply, null);
    // Results travel only in their masked form.
    assert.match(c.result, /a•+@example\.org/);
    assert.doesNotMatch(JSON.stringify(history), /private reasoning|alex@example\.org|dev-01/);
  }
});

test('a verified prefix persists across turns without crediting a reused ID for an old message', t => {
  const { source } = fixture(t, { next: messages, record(log, intents, second) {
    investigation(log, intents);
    const reused = log.append('call_intent', { turn: 2, call_id: 't1', tool: 'fetch_all_payments' });
    log.append('call_outcome', { intent: reused.seq, result, result_sha256: sha256(result), ran: true, shown: true });
    const appended = [{ role: 'assistant', content: 'No call' }];
    const payload = JSON.stringify({ ...second, messages: [...second.messages, ...appended] });
    log.append('send_intent', { turn: 3, send: 3, forced: true, new_messages: appended,
      request_sha256: sha256(payload), request_bytes: Buffer.byteLength(payload) });
  } });
  const [first, second, third] = turnHistory(source).attempts[0].invocations;
  assert.deepEqual(first.calls[0].included_in, [second.seq, third.seq]);
  assert.deepEqual(first.calls[0].replies, [second.reply]);
  assert.equal(second.calls[0].delivery, 'unmatched');
});

test('restart joins only the pinned predecessor and never carries evidence across attempts', t => {
  const prior = fixture(t, { record: (log, intents) => investigation(log, intents, 'before_send') }).source;
  const { source } = fixture(t, { next: messages, record: investigation, change: ({ header }) => {
    header.attempt = 2;
    header.run_id += '-a2';
    header.restart_of = { run_id: prior.run_id, head: prior.head };
  } });
  const [a, b] = turnHistory(source, prior).attempts;
  assert.deepEqual([a.head, b.head], [prior.head, source.head]);
  assert.equal(a.invocations[0].calls[0].delivery, 'no_later_request');
  assert.equal(b.invocations[0].calls[0].delivery, 'included');
  assert.equal(turnHistory(source).status, 'verification_failed');
  appendFileSync(prior.path, '{');
  assert.deepEqual(turnHistory(source, prior), { status: 'verification_failed' });
});

test('one message cannot deliver two identical results, and a changed request withholds history', t => {
  function record(log, [first, second]) {
    log.append('send_intent', { ...first, turn: 1 });
    reply(log, 1);
    call(log, 't1', result);
    call(log, 't1', result);
    log.append('send_intent', { ...second, turn: 2 });
  }
  const { source } = fixture(t, { next: messages, record });
  assert.deepEqual(turnHistory(source).attempts[0].invocations[0].calls.map(c => c.delivery), ['included', 'unmatched']);
  const bad = fixture(t, { record, change: ({ intents }) => intents[1].request_bytes++ });
  assert.deepEqual(turnHistory(bad.source), { status: 'verification_failed' });
});

test('recorded-only chronology separates shortening tries, refusals, tool failures and missing outcomes', t => {
  const { source } = fixture(t, {
    change: ({ header, pin }) => { header.harness_version = pin.harness_version = 'a'.repeat(64); },
    record(log) {
      log.append('send_intent', { turn: 1, send: 1 });
      reply(log, 1);
      call(log, 'x', '{"error":{"code":"bad"}}', false);
      call(log, 'y', '{"error":{"code":"bad"}}');
      log.append('nudge', { turn: 1, text: 'Try again' });
      const main = log.append('send_intent', { turn: 2, send: 2 });
      reply(log, main.seq);
      const parent = log.append('call_intent', { turn: 2, tool: 'propose', call_id: 'z' });
      for (const n of [1, 2]) {
        const s = log.append('send_intent', { purpose: 'shorten_summary', turn: 2, send: n + 2, try: n });
        reply(log, s.seq);
      }
      log.append('call_outcome', { intent: parent.seq, ran: true, shown: true, result, result_sha256: sha256(result) });
      log.append('proposal_retry', { turn: 2, intent: parent.seq, attempt: 1 });
      const final = log.append('send_intent', { turn: 3, send: 5 });
      reply(log, final.seq);
      const failed = log.append('call_intent', { turn: 3, tool: 'wait' });
      log.append('call_outcome', { intent: failed.seq, ran: true, shown: false, harness_error: 'internal detail' });
      log.append('call_intent', { turn: 3, tool: 'propose' });
    },
  });
  const [a, b, short1, short2, last] = turnHistory(source).attempts[0].invocations;
  assert.deepEqual(a.calls.map(c => c.status), ['refused', 'tool_error']);
  assert.equal(a.notes[0].type, 'nudge');
  assert.equal(b.notes[0].call, b.calls[0].seq);
  assert.equal(b.calls[0].delivery, 'unavailable');
  assert.deepEqual([short1.try, short2.try], [1, 2]);
  assert.equal(short1.parent_call, b.calls[0].seq);
  assert.equal(short2.parent_call, b.calls[0].seq);
  assert.deepEqual(last.calls.map(c => c.status), ['harness_error', 'missing_outcome']);
  assert.equal(last.calls[1].added_to_history, null);
});
