import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { batchPin, batchRunId, harnessVersion } from '../e1/batch.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { turnHistory } from '../e1/discovery-history.mjs';
import { OUTPUT_LIMITS } from '../e1/loop.mjs';
import { compareContext, historicalRequests } from '../e1/discovery-requests.mjs';
import { maskedFields } from '../e1/discovery-card.mjs';
import { inspector, resultTable } from '../e1/discovery-inspector.mjs';
import { traceExplorer } from '../e1/discovery-trace.mjs';
import { PROMPTS, toolsetOf } from '../e1/prompt.mjs';
import { renderProposal } from '../e1/render.mjs';
import { e1Request } from '../e1/request.mjs';
import { closeNotRun, createRunLog, sha256 } from '../e1/run-log.mjs';
import { shortenRequest } from '../e1/shorten.mjs';

// The writer side deliberately uses today's request builders. A new harness must freeze its own inputs.
function fixture(t, system, edit = () => {}, { resume = false, effort, limit = 8192 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'trace-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const batch = 'fictional', card = { model: 'fixture' }, caseId = 'dev-01', caps = OUTPUT_LIMITS[limit], harness = harnessVersion({ system, caps });
  const pin = batchPin({ batch, harness, system, worldVersion: 'example', card, effort, caps, cases: [{ id: caseId }], repeats: 1 });
  const run_id = batchRunId({ batch, caseId, repeat: 1, harness });
  const header = { batch, run_id, world: 'simulated', world_version: pin.world_version, harness_version: harness,
    attempt: 1, restart_of: null, case_id: caseId, repeat: 1, batch_sha256: sha256(canonicalJson(pin)) };
  const tools = toolsetOf(system).toolset.definitions.map(({ name, description, schema }) =>
    ({ type: 'function', function: { name, description, strict: true, parameters: schema } }));
  const trigger = { alert: 'fictional' };
  const first = e1Request({ card, effort, outputCap: limit, system, tools, trigger, history: [] });
  const history = [{ role: 'assistant', content: 'Inspect' }, { role: 'user', content: 'Propose now' }];
  const forced = e1Request({ card, effort, outputCap: limit, system, tools: tools.slice(-1), trigger, history,
    toolChoice: { type: 'function', function: { name: 'propose' } } });
  const text = 'Store {c1} ' + 'abc '.repeat(260);
  const tries = [null, { added: [], length: 1030 }].map(last => shortenRequest({ card, text, last }));
  const bodies = [first, forced, ...tries];
  const intents = bodies.map((body, i) => ({
    turn: i ? 2 : 1, send: i + 1, ...(i < 2 ? { forced: !!i } : { purpose: 'shorten_summary', try: i - 1 }),
    new_messages: structuredClone(body.messages.slice(i === 1 ? 2 : 1)),
    request_sha256: sha256(JSON.stringify(body)), request_bytes: Buffer.byteLength(JSON.stringify(body)),
  }));
  edit({ pin, header, intents, bodies });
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
  if (resume) {
    const extra = [{ role: 'user', content: 'Try again' }];
    const payload = JSON.stringify({ ...forced, messages: [...forced.messages, ...extra] });
    send({ turn: 3, send: 5, forced: true, new_messages: extra, request_sha256: sha256(payload),
      request_bytes: Buffer.byteLength(payload) });
    closeNotRun(log, 'crashed');
    return { source: { path, head: log.head, run_id } };
  }
  const made = system === PROMPTS.v4 && renderProposal({ summary: 'Store {c1}', claims: [], cause_note: null, side_findings: [] }, []);
  log.append('proposal', { intent: seq, turn: 2, arguments: made ? made.proposal : { summary: 'Store' },
    ...(made && { rendering: made.rendering }), summary_shortened: { accepted: true } });
  log.append('priced_proposal', { hidden: 'later price' });
  closeNotRun(log, 'crashed');
  return { source: { path, head: log.head, run_id }, bodies };
}

for (const [name, system, effort, limit] of [...Object.entries(PROMPTS), ['v3', PROMPTS.v3, 'high'], ['v3', PROMPTS.v3, 'high', 32768],
  ['v4', PROMPTS.v4, 'low', 32768]]) test([name, effort, limit].filter(Boolean).join(' at ') + ' reconstructs independent shortening and forced sends', t => {
  const { source, bodies } = fixture(t, system, undefined, { effort, limit });
  assert.deepEqual(bodies.map(b => b.max_completion_tokens), [limit ?? 8192, limit ?? 8192, 2048, 2048], 'nor does the limit reach the shortener');
  assert.deepEqual(bodies.map(b => b.reasoning_effort), [effort ?? 'low', effort ?? 'low', 'low', 'low'], 'only the shortener stays low');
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

test('only equal adjacent verified context folds, including transitions into and out of shortening', t => {
  const { source } = fixture(t, PROMPTS.v4, undefined, { resume: true });
  const [attempt] = turnHistory(source).attempts;
  const pages = attempt.invocations.map(i => inspector(attempt, i));
  assert.deepEqual(pages.map(p => p.includes('<details open><summary>System prompt')), [true, false, true, false, true]);
  const first = attempt.invocations[0].request.body.tools;
  assert.ok(pages[0].includes('<details><summary>' + first.length + ' tool schemas in request order · SHA-256 '
    + sha256(JSON.stringify(first)) + '</summary><pre tabindex="0">' + JSON.stringify(first, null, 2)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</pre></details>'));
  assert.match(pages[0], /No verified comparison[\s\S]*Tool choice · No verified comparison[\s\S]*required/);
  assert.match(pages[1], /<details><summary>1 tool schema[\s\S]*Removed<\/dt>[\s\S]*Tool choice · Changed/);
  assert.deepEqual(attempt.invocations[1].request.context.changes.removed, first.slice(0, -1).map(t => t.function.name));
  assert.match(pages[2], /System prompt · changed[\s\S]*No tools/);
  assert.ok(pages[2].includes('0 tool schemas in request order · SHA-256 ' + sha256('[]')));
  assert.match(pages[2], /Removed<\/dt><dd>propose[\s\S]*Tool choice · Changed[\s\S]*Not specified/);
  assert.match(pages[3], /No tools in this request. Repeated from previous request/);
  assert.match(pages[3], /Shortening input[\s\S]*Your last version/);
  assert.match(pages[4], /System prompt · changed[\s\S]*<details open><summary>Trigger/);
  assert.match(pages[4], /<details open><summary>Earlier messages · 2[\s\S]*Inspect/);
  assert.doesNotMatch(pages[4], /data-earlier|Your last version/);
  assert.match(pages[4], /Added<\/dt>[\s\S]*Tool choice · Changed/);
});

test('a withheld send breaks continuity and has a different explanation from a missing reconstruction', t => {
  const { source } = fixture(t, PROMPTS.v3, ({ intents, bodies }) => {
    const content = 'Bearer fictional_token_for_testing';
    intents[2].new_messages[0].content = bodies[2].messages[1].content = content;
    const payload = JSON.stringify(bodies[2]);
    Object.assign(intents[2], { request_bytes: Buffer.byteLength(payload), request_sha256: sha256(payload) });
  });
  const [attempt] = turnHistory(source).attempts;
  const hidden = inspector(attempt, attempt.invocations[2]);
  assert.match(hidden, /Verified request withheld[\s\S]*Output limit \(tokens\)<\/dt><dd>Withheld by privacy policy/);
  assert.doesNotMatch(hidden, /fictional_token|Full request JSON|schemas in request order/);
  const next = inspector(attempt, attempt.invocations[3]);
  assert.match(next, /<details open><summary>System prompt<\/summary>/);
  assert.match(next, /No tools in this request. No verified comparison[\s\S]*Tool choice · No verified comparison/);
  assert.doesNotMatch(next, /System prompt · changed|Repeated from previous request/);
  const missing = fixture(t, PROMPTS.v3, ({ header }) => delete header.batch_sha256);
  const page = traceExplorer(turnHistory(missing.source), '');
  assert.match(page, /Recorded additions only[\s\S]*Output limit \(tokens\)<\/dt><dd>Unavailable/);
  assert.doesNotMatch(page, /Withheld by privacy policy/);
});

test('identical display copies do not prove matching instructions, tools or history', () => {
  const body = content => ({ messages: [{ role: 'system', content }, { role: 'user', content }],
    tools: [{ function: { name: 'lookup', description: content } }] });
  const a = body('alex@example.org'), b = body('anna@example.org');
  assert.deepEqual(maskedFields(a, []), maskedFields(b, []));
  b.messages.push({ role: 'user', content: 'next' });
  const context = compareContext(a, b, 1);
  assert.equal(context.systemRepeated, false);
  assert.equal(context.prefixRepeated, false);
  assert.deepEqual(context.changes.changed, ['lookup']);
  assert.notEqual(context.schemaHash, compareContext(null, a, 1).schemaHash);
  assert.doesNotMatch(JSON.stringify(context), /example.org/);
});

test('schema differences and tool choice have independent comparisons', () => {
  const tool = name => ({ function: { name, strict: true } });
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(tool);
  const before = { messages: [{ role: 'system', content: 'Inspect' }], tools: [a, b, c, d], tool_choice: 'required' };
  const after = { ...before, tools: [tool('new'), c, { function: { strict: true, name: 'b' } }, d] };
  const schema = compareContext(before, after, 0);
  assert.equal(schema.choiceRepeated, true);
  assert.equal(schema.schemasRepeated, false);
  assert.deepEqual(schema.changes, { added: ['new'], removed: ['a'], changed: ['b'], reordered: ['c', 'b'] });
  const choice = compareContext(before, { ...before, tool_choice: 'auto' }, 0);
  assert.equal(choice.schemasRepeated, true);
  assert.equal(choice.choiceRepeated, false);
  assert.equal(choice.changes, undefined);
  assert.equal(choice.schemaHash, sha256(JSON.stringify(before.tools)));
});

test('only bounded lossless rectangles produce tables, with keys matched by name and markup escaped', () => {
  const rows = [{ '<img>': '</td><script>', count: 0 }, { count: null, '<img>': false }];
  const table = resultTable(JSON.stringify({ result: { rows } }));
  assert.match(table, /<th scope="col">&lt;img&gt;<\/th>[\s\S]*&lt;script&gt;[\s\S]*<td>false<\/td><td>null<\/td>/);
  assert.doesNotMatch(table, /<img>|<script>/);
  for (const text of ['[{"a":1,"a":2}]', '[{"a":9007199254740993}]', 'bad',
    ...[[], [{ a: 1 }, { b: 1 }], [{ a: [1] }], Array(101).fill({ a: 1 })].map(v => JSON.stringify(v))])
    assert.equal(resultTable(text), '');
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
