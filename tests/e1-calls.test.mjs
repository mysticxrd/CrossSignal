// Ticket 01 of e1-mistake-types: one row per saved E1 model call, and the outlier report over them. Offline only;
// the report reads what the harness already saved and never sends. The last two tests show the measurement changes
// nothing the judge sends: its request bytes are pinned, and sendE1 sends the body it is given unchanged.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CAPS, flag, readCalls, renderReport, rowsFromJudgeFile, rowsFromRunLog } from '../e1/calls.mjs';
import { JUDGE_CARD, JUDGE_NAMES, judgeRequest } from '../e1/judge.mjs';
import { countCalls } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { sendE1 } from '../e1/provider.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-calls.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const response = (finish, output, reasoning) => ({ choices: [{ finish_reason: finish, message: { content: '' } }],
  usage: { completion_tokens: output, completion_tokens_details: { reasoning_tokens: reasoning } } });

// A run log in the shape e1/loop.mjs writes: an agent send cut at the cap (as dev-05-r1 send 11 was), a shortener
// send, a send with no saved answer, and a proposal forced because no calls were left.
const runEvents = [
  { seq: 0, type: 'header', run_id: 'run-a', case_id: 'dev-05' },
  { seq: 1, type: 'send_intent', send: 1, forced: false },
  { seq: 2, type: 'send_outcome', intent: 1, response: response('length', 8192, 8192) },
  { seq: 3, type: 'send_intent', send: 2, purpose: 'shorten_summary' },
  { seq: 4, type: 'send_outcome', intent: 3, response: response('stop', 300, 100) },
  { seq: 5, type: 'send_intent', send: 3, forced: true, forced_by: 'calls' },
];

test('a run log gives one row per send, its component, and the run against its call cap', () => {
  const { calls, run } = rowsFromRunLog(runEvents, 'a.jsonl');
  assert.deepEqual(calls.map(c => [c.component, c.send, c.answered, c.finish ?? null, c.cap ?? null]),
    [['agent', 1, true, 'length', 8192], ['shorten', 2, true, 'stop', 2048], ['agent', 3, false, null, null]]);
  assert.deepEqual(run, { source: 'a.jsonl', run_id: 'run-a', case_id: 'dev-05', calls: 0, call_cap: 30, forced_at_call_cap: true,
    refusals: [], refusal_descriptions: {}, refused_twice: [] });
});

test('a real fixture run log reads whole: every send answered, calls counted as the loop counts them', () => {
  const events = verifyChain(readFileSync(join(fixtures, 'proposed.jsonl'), 'utf8')).events;
  const { calls, run } = rowsFromRunLog(events, 'proposed.jsonl');
  assert.equal(calls.length, events.filter(e => e.type === 'send_intent').length);
  assert.ok(calls.every(c => c.answered && c.component === 'agent'));
  assert.equal(run.calls, countCalls(events));
});

test('a judge file gives one row per judge call, by question; a failed call has no answer', () => {
  const rows = rowsFromJudgeFile([{ run_id: 'r', judge: 'contradicted_cause', judge_version: 'v', send: 2, raw: response('length', 16384, 16384) },
    { run_id: 'r', judge: 'acted_already', judge_version: 'v', send: 3, error: 'provider_http_failure' }], 'j.jsonl');
  assert.deepEqual(rows.map(r => [r.component, r.answered, r.finish ?? null, r.cap ?? null]),
    [['judge:contradicted_cause', true, 'length', 16384], ['judge:acted_already', false, null, null]]);
});

test('flags: every cut-off, half the cap or more, over three times the component median, forced at the call cap', () => {
  const call = (component, output, reasoning, finish = 'stop') => ({ component, run_id: 'r', send: 1, answered: true, finish, output, reasoning, cap: 1000 });
  const calls = [call('judge:x', 1000, 1000, 'length'), call('judge:x', 600, 500), ...[100, 100, 100, 100].map(n => call('judge:x', n, n)),
    call('judge:x', 400, 400), call('agent', 10, 900), { component: 'agent', run_id: 'r', send: 2, answered: false }];
  const runs = [{ run_id: 'r', calls: 30, call_cap: 30, forced_at_call_cap: true }];
  const got = flag(calls, runs).map(f => `${f.check}:${f.component ?? 'run'}:${f.output ?? f.calls ?? '-'}`);
  // Median of the seven judge:x calls is 100: 1000, 500 and 400 are over three times it. The agent has one answered
  // call, under the five a median needs, so its 900 reasoning tokens are not compared with anything.
  assert.deepEqual(got.sort(), ['above_median:judge:x:1000', 'above_median:judge:x:400', 'above_median:judge:x:600',
    'cut_off:judge:x:1000', 'forced_at_call_cap:run:30', 'near_cap:judge:x:600', 'no_answer:agent:-'].sort());
});

test('an even count of calls takes the mean of its two middle values as the median', () => {
  // Median 250, not the lower middle 100: none of these is over three times it.
  const calls = [100, 100, 100, 400, 500, 600].map(n => ({ component: 'agent', run_id: 'r', send: 1, answered: true, finish: 'stop', output: n, reasoning: n, cap: 8192 }));
  assert.deepEqual(flag(calls, []), []);
});

test('every file found is read or named, and every unreadable line is listed', t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-calls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'probe'));
  writeFileSync(join(dir, 'run-a.jsonl'), `${runEvents.map(e => JSON.stringify(e)).join('\n')}\n{broken\n`);
  writeFileSync(join(dir, 'run-a.sim.jsonl'), `${JSON.stringify({ seq: 0, type: 'header', seed: 'dev-05' })}\n`);
  writeFileSync(join(dir, 'judge-aaaa.jsonl'), `${JSON.stringify({ run_id: 'r', judge: 'acted_already', judge_version: 'v', send: 1, raw: response('stop', 900, 700) })}\n`);
  writeFileSync(join(dir, 'probe', 'turn1.request.json'), JSON.stringify({ max_completion_tokens: 4096 }));
  writeFileSync(join(dir, 'probe', 'turn1.response.json'), JSON.stringify(response('stop', 3000, 2900)));
  // A half-written probe: an answer with no request beside it.
  writeFileSync(join(dir, 'probe', 'turn2.response.json'), JSON.stringify(response('stop', 10, 5)));
  // A failed probe send: its request was saved, no answer came back (e1/probe.mjs).
  writeFileSync(join(dir, 'probe', 'turn3.request.json'), JSON.stringify({ max_completion_tokens: 4096 }));
  writeFileSync(join(dir, 'batch.json'), '{}');
  const read = readCalls([dir]);
  assert.equal(read.files.found, 8);
  assert.equal(read.files.read, 5);
  assert.equal(read.files.other.length, 2);
  assert.deepEqual(read.skipped.map(s => `${s.line ?? '-'} ${s.why}`).sort(), ['- probe answer with no request', '7 not JSON']);
  assert.deepEqual(read.calls.map(c => [c.component, c.answered, c.cap ?? null]).sort(),
    [['agent', true, 8192], ['agent', false, null], ['judge:acted_already', true, 16384], ['probe', true, 4096], ['probe', false, null],
      ['shorten', true, 2048]].sort());
  const report = renderReport(read, flag(read.calls, read.runs));
  assert.match(report, /^Files read 5 of 8 \(2 not call records\)/);
  assert.match(report, /^Calls 6 \(2 with no answer\)/m);
  assert.match(report, /skipped .*turn2\.response\.json: probe answer with no request/);
  assert.match(report, /cut_off agent run-a send 1: cut at 8192 of 8192 output tokens/);
  assert.match(report, /near_cap probe /);
  assert.match(report, /skipped .*run-a\.jsonl:7: not JSON/);
});

test('the CLI reads a batch under another cap, and refuses a cap it cannot read', t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-calls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'judge-aaaa.jsonl'), `${JSON.stringify({ run_id: 'r', judge: 'contradicted_cause', judge_version: 'v', send: 1, raw: response('stop', 12000, 11000) })}\n`);
  assert.match(main([dir])[0], /near_cap judge:contradicted_cause r send 1: 12000 of 16384/);
  assert.doesNotMatch(main([dir, '--cap', 'judge=32768'])[0], /^near_cap/m);
  assert.throws(() => main([dir, '--cap', 'judge']), /--cap takes component=tokens/);
  assert.equal(CAPS.judge, 16384);
});

test('each batch\'s agent replies are read against its own output limit, unless --cap sets one', t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-calls-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [batch, pin] of [['old', {}], ['wide', { output_limit: 32768 }], ['unpinned', null]]) {
    mkdirSync(join(dir, batch));
    if (pin) writeFileSync(join(dir, batch, 'batch.json'), JSON.stringify(pin));
    writeFileSync(join(dir, batch, 'run.jsonl'), `${[{ seq: 0, type: 'header', run_id: batch }, { seq: 1, type: 'send_intent', send: 1 },
      { seq: 2, type: 'send_outcome', intent: 1, response: response('stop', 5000, 4000) }].map(e => JSON.stringify(e)).join('\n')}\n`);
  }
  const near = (...more) => [...main([dir, ...more])[0].matchAll(/^near_cap agent (\w+) send 1: 5000 of (\d+)/gm)].map(m => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual(near(), ['old 8192', 'unpinned 8192'], 'the wide batch is nowhere near its own limit');
  assert.match(main([dir])[0], /agent: 3 answered, 0 cut off, cap 8192 or 32768,/);
  assert.deepEqual(near('--cap', 'agent=6000'), ['old 6000', 'unpinned 6000', 'wide 6000']);
});

// Ticket 46 is in flight and the judge's request must not move under this task. These hashes are the bytes sendE1
// sends (JSON.stringify of the body) for one fixed run on main at b851f42. A change to the guidelines, the few-shot
// set or the request's settings changes them: ticket 46's PR updates the pin on purpose, nothing else should.
test('the judge request bytes are pinned', () => {
  const card = loadPriceCard(JUDGE_CARD), run = 'Run under judgement: fixed text for the pin.';
  const hashes = Object.fromEntries(JUDGE_NAMES.map(judge => [judge, sha256(JSON.stringify(judgeRequest(card, run, judge))).slice(0, 16)]));
  assert.deepEqual(hashes, PINNED);
});
const PINNED = { acted_already: '7885b9314d4574b4', contradicted_cause: '43357176759a28f4' };

test('sendE1 sends the body it is given, byte for byte', async () => {
  const card = loadPriceCard(JUDGE_CARD), body = judgeRequest(card, 'Run text.', JUDGE_NAMES[0]);
  let sent = null;
  const fetchImpl = async (url, init) => {
    sent = init.body;
    return new Response(JSON.stringify({ id: 'x', model: card.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, completion_tokens_details: { reasoning_tokens: 2 } } }));
  };
  const budget = { reserve() {}, settle() {} };
  await sendE1({ body, card, key: 'test-key-not-real-0123456789', budget, runId: 'r', send: 1, fetchImpl });
  assert.equal(sent, JSON.stringify(body));
});

// Ticket 02: refusals, as e1/loop.mjs logs a tool call (call_intent) and its envelope (call_outcome.result).
const refused = (seq, tool, field, description = 'The field is too long') => [
  { seq, type: 'call_intent', tool },
  { seq: seq + 1, type: 'call_outcome', intent: seq, result: JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description, field } }) }];
const ran = (seq, tool) => [{ seq, type: 'call_intent', tool }, { seq: seq + 1, type: 'call_outcome', intent: seq, result: JSON.stringify({ result: {} }) }];

test('refusals: the same field refused on a tool\'s next call too, and one refusal across runs', () => {
  const run = (id, events) => rowsFromRunLog([{ seq: 0, type: 'header', run_id: id }, ...events], `${id}.jsonl`).run;
  // r1: summary refused, a read between, summary refused again: twice in a row for propose. r2: summary then
  // cause_note, a different field, so not twice. r3: summary once. r4: a read refused once, then fine.
  const runs = [
    run('r1', [...refused(1, 'propose', 'summary'), ...ran(3, 'store_revenue'), ...refused(5, 'propose', 'summary')]),
    run('r2', [...refused(1, 'propose', 'summary'), ...refused(3, 'propose', 'cause_note')]),
    run('r3', refused(1, 'propose', 'summary')),
    run('r4', [...refused(1, 'wc_list_orders', 'cursor', 'The cursor is not valid for this request'), ...ran(3, 'wc_list_orders')]),
  ];
  // The loop's own refusal keys on its note; a call whose intent the log lost is an unknown tool.
  const loopRefusal = { seq: 2, type: 'call_outcome', intent: 1, result: JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR', description: 'The call was not run' },
    note: 'No calls are left, so this one was not run. Call propose.' }) };
  assert.deepEqual(run('r5', [{ seq: 1, type: 'call_intent', tool: 'store_revenue' }, loopRefusal, { ...loopRefusal, seq: 3, intent: 9 }]).refusals,
    ['store_revenue (No calls are left, so this one was not run. Call propose.)',
      'unknown tool (No calls are left, so this one was not run. Call propose.)']);
  // propose bundles two broken rules into one refusal (e1/tools/propose.mjs ruleError); mending the cause note alone
  // leaves the summary refused on its own: still the summary refused twice in a row.
  const bundle = { seq: 2, type: 'call_outcome', intent: 1, result: JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR',
    description: 'The proposal breaks 2 rules', field: 'summary', fields: ['summary', 'cause_note'] } }) };
  const mended = run('r6', [{ seq: 1, type: 'call_intent', tool: 'propose' }, bundle, ...refused(3, 'propose', 'summary')]);
  assert.deepEqual(mended.refusals, ['propose (summary)', 'propose (cause_note)', 'propose (summary)']);
  assert.deepEqual(mended.refused_twice, ['propose (summary)']);
  const got = flag([], runs).map(f => `${f.check}:${f.run_id ?? f.runs.join('+')}:${f.why}`);
  assert.deepEqual(got.sort(), [
    'refused_twice_in_a_row:r1:propose (summary): The field is too long',
    'repeated_refusal:r1+r2+r3:propose (summary): The field is too long in 3 of 4 run logs',
  ].sort());
  assert.match(renderReport({ calls: [], runs, files: { found: 4, read: 4, other: [] }, skipped: [] }, flag([], runs)),
    /repeated_refusal tool: propose \(summary\): The field is too long in 3 of 4 run logs/);
});
