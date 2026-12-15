import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { batchPin, batchRunId, harnessVersion } from '../e1/batch.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { turnHistory } from '../e1/discovery-history.mjs';
import { historicalRequests } from '../e1/discovery-requests.mjs';
import { traceExplorer } from '../e1/discovery-trace.mjs';
import { PROMPTS, toolsetOf } from '../e1/prompt.mjs';
import { renderProposal } from '../e1/render.mjs';
import { e1Request } from '../e1/request.mjs';
import { closeNotRun, createRunLog, sha256 } from '../e1/run-log.mjs';
import { shortenRequest } from '../e1/shorten.mjs';

// The writer side deliberately uses today's request builders. A new harness must freeze its own inputs.
function fixture(t, system, edit = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'trace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const batch = 'fictional', card = { model: 'fixture' }, caseId = 'dev-01', harness = harnessVersion({ system });
  const pin = batchPin({ batch, harness, system, worldVersion: 'example', card, cases: [{ id: caseId }], repeats: 1 });
  const run_id = batchRunId({ batch, caseId, repeat: 1, harness });
  const header = { batch, run_id, world: 'simulated', world_version: pin.world_version, harness_version: harness,
    attempt: 1, restart_of: null, case_id: caseId, repeat: 1, batch_sha256: sha256(canonicalJson(pin)) };
  const tools = toolsetOf(system).toolset.definitions.map(({ name, description, schema }) =>
    ({ type: 'function', function: { name, description, strict: true, parameters: schema } }));
  const trigger = { alert: 'fictional' };
  const first = e1Request({ card, system, tools, trigger, history: [] });
  const history = [{ role: 'assistant', content: 'Inspect' }, { role: 'user', content: 'Propose now' }];
  const forced = e1Request({ card, system, tools: tools.slice(-1), trigger, history,
    toolChoice: { type: 'function', function: { name: 'propose' } } });
  const text = 'Store {c1} ' + 'abc '.repeat(260);
  const tries = [null, { added: [], length: 1030 }].map(last => shortenRequest({ card, text, last }));
  const bodies = [first, forced, ...tries];
  const intents = bodies.map((body, i) => ({
    turn: i ? 2 : 1, send: i + 1, ...(i < 2 ? { forced: !!i } : { purpose: 'shorten_summary', try: i - 1 }),
    new_messages: structuredClone(body.messages.slice(i === 1 ? 2 : 1)),
    request_sha256: sha256(JSON.stringify(body)), request_bytes: Buffer.byteLength(JSON.stringify(body)),
  }));
  edit({ pin, header, intents });
  writeFileSync(join(dir, 'batch.json'), JSON.stringify(pin));
  const path = join(dir, 'attempt.jsonl'), log = createRunLog(path, header);
  const send = intent => {
    const { seq } = log.append('send_intent', intent);
    log.append('send_outcome', { intent: seq, response: { choices: [{ message: { reasoning_content: 'private reasoning' } }] } });
  };
  send(intents[0]);
  send(intents[1]);
  const { seq } = log.append('call_intent', { tool: 'propose', turn: 2, arguments: JSON.stringify({ summary: text }) });
  tries.forEach((_, i) => send(intents[i + 2]));
  log.append('call_outcome', { intent: seq, ran: true, shown: false, result: '{}', result_sha256: sha256('{}') });
  const made = system === PROMPTS.v4 && renderProposal({ summary: 'Store {c1}', claims: [], cause_note: null, side_findings: [] }, []);
  log.append('proposal', { intent: seq, turn: 2, arguments: made ? made.proposal : { summary: 'Store' },
    ...(made && { rendering: made.rendering }), summary_shortened: { accepted: true } });
  log.append('priced_proposal', { hidden: 'later price' });
  closeNotRun(log, 'crashed');
  return { source: { path, head: log.head, run_id }, bodies };
}

for (const [name, system] of Object.entries(PROMPTS)) test(name + ' reconstructs independent shortening and forced sends', t => {
  const { source, bodies } = fixture(t, system);
  const original = readFileSync(source.path);
  const history = turnHistory(source);
  assert.equal(history.status, 'recorded');
  const sends = history.attempts[0].invocations;
  assert.equal(sends.length, 4);
  sends.forEach(({ request }, i) => {
    assert.equal(request.display, 'exact');
    assert.equal(JSON.stringify(request.body), JSON.stringify(bodies[i]));
    assert.equal(request.recorded.prompt_sha256, sha256(bodies[i].messages[0].content));
  });
  const html = traceExplorer(history, '');
  assert.match(html, /Shortening input[\s\S]*No tools in this request[\s\S]*2048/);
  assert.doesNotMatch(html, /later price|private reasoning/);
  if (name === 'v4') assert.match(html, /Store \{c1\}[\s\S]*after figure rendering[\s\S]*Store a figure code could not confirm/);
  assert.deepEqual(readFileSync(source.path), original);
});

test('a changed plan, prompt or shortening request cannot disclose even a verified prefix', t => {
  for (const edit of [
    ({ pin }) => pin.repeats++,
    ({ pin, header }) => { pin.prompt_version = sha256(PROMPTS.v3); header.batch_sha256 = sha256(canonicalJson(pin)); },
    ({ intents }) => intents[2].request_bytes++,
    ({ intents }) => intents[3].request_sha256 = intents[2].request_sha256,
    ({ intents }) => intents[3].new_messages[0].content += 'changed',
    ({ intents }) => intents[2].purpose = 'unknown',
  ]) assert.deepEqual(historicalRequests(fixture(t, PROMPTS.v4, edit).source), { status: 'verification_failed' });
  const { source } = fixture(t, PROMPTS.v4, ({ header }) => delete header.batch_sha256);
  assert.deepEqual(historicalRequests(source), { status: 'unavailable' });
});
