import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { batchRunId } from '../e1/batch.mjs';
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

function fixture(t, { v1 = false, promptV1 = v1, next = delta, change = () => {} } = {}) {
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
  log.append('send_intent', intents[0]);
  log.append('send_outcome', { intent: 1, response: { reasoning_content: 'private reasoning' } });
  log.append('send_intent', intents[1]);
  closeNotRun(log, 'crashed');
  return { source: { path, run_id, head: log.head }, first, second };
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
