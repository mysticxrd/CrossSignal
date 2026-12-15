import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { batchRunId } from '../e1/batch.mjs';
import { turnHistory } from '../e1/discovery-history.mjs';
import { inspector, recordedOutput } from '../e1/discovery-inspector.mjs';
import { traceExplorer, traceScript } from '../e1/discovery-trace.mjs';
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

const payA = 'pay_aaaaaaaaaaaaaa', payB = 'pay_bbbbbbbbbbbbbb', razor = 'order_cccccccccccccc';
const refund = 'rfnd_dddddddddddddd', event = 'evt_eeeeeeeeeeeeee', msg = 'msg_ffffffffffffff';
const plan = { effects: [{ order_ids: [41, 42] }, { order_ids: [41] }], asks: [{ order_id: 43 }],
  evidence_ids: [payA, 'order:43', event, 'ga4:2026-10-01'], side_findings: [{ evidence_ids: [msg] }] };

// Each tuple is a call, its arguments, and its actual returned page. Only
// selected outcomes enter the next verified request, independently of citations.
function evidenceFixture(t, pages, { prior, noProposal = false, unanswered } = {}) {
  const results = pages.map(([, , result]) => JSON.stringify({ result }));
  const next = results.flatMap((content, i) => pages[i][3] === false ? []
    : [{ role: 'tool', tool_call_id: 'c' + i, content }]);
  next.push({ role: 'user', content: 'Propose now' });
  return fixture(t, { next, change({ header }) {
    if (!prior) return;
    header.attempt = 2;
    header.run_id += '-a2';
    header.restart_of = { run_id: prior.run_id, head: prior.head };
  }, record(log, [first, second]) {
    log.append('send_intent', { ...first, turn: 1, send: 1 });
    reply(log, 1);
    pages.forEach(([tool, args], i) => {
      const call = log.append('call_intent', { turn: 1, call_id: 'c' + i, tool, arguments: JSON.stringify(args) });
      log.append('call_outcome', { intent: call.seq, result: results[i], result_sha256: sha256(results[i]), ran: true, shown: true });
    });
    if (unanswered) log.append('call_intent', { turn: 1, tool: 'fetch_payment', arguments: JSON.stringify({ payment_id: unanswered }) });
    if (noProposal) return;
    const send = log.append('send_intent', { ...second, turn: 2, send: 2 });
    reply(log, send.seq);
    const call = log.append('call_intent', { turn: 2, tool: 'propose', arguments: JSON.stringify(plan) });
    const result = JSON.stringify({ result: { kind_of_action: 'fixture' } });
    log.append('call_outcome', { intent: call.seq, result, result_sha256: sha256(result), ran: true, shown: false });
    log.append('proposal', { turn: 2, intent: call.seq, arguments: plan });
    log.append('priced_proposal', { hidden: 'later price' });
  } }).source;
}

test('order links retain page rows, citation locations and verified sends as independent facts', t => {
  const source = evidenceFixture(t, [
    ['fetch_all_payments', {}, { items: [{ id: payA, order_id: razor }, { id: payB }], total: 80, next: 'cursor' }],
    ['wc_get_order', { order_id: 41 }, { order: { id: 41 }, notes: [
      { author: 'system', customer_note: false, note: 'Razorpay OrderId: ' + razor }] }],
    ['wc_list_orders', {}, [{ id: 42, transaction_id: payB, line_items: [{ id: 43 }] }]],
    ['fetch_all_refunds', {}, { items: [{ id: refund, payment_id: payB }] }],
    ['webhook_deliveries', {}, { items: [{ event_id: event, entity_id: refund, event: 'refund.created' }] }],
    ['list_messages', {}, { items: [{ id: msg, order_ref: '43', text: 'order 41' }] }],
    ['fetch_payment', { payment_id: payA }, { id: payA }, false],
    ['price_orders', { effects: plan.effects }, { recoverable: { orders: 1 }, targeted_orders: 2 }],
    ['compare_records', {}, { rows: [{ orders: 2, created_at: 42, order_ids: [41, 42] }] }],
  ]);
  const [attempt] = turnHistory(source).attempts;
  const { head, targets, calls, citations } = attempt.associations;
  const [first, second] = attempt.invocations;
  assert.equal(head, source.head);
  assert.deepEqual(targets, ['order:41', 'order:42', 'order:43']);
  assert.deepEqual(calls[0].records, [
    { index: 0, refs: [payA, razor], links: [], order: 'order:41' },
    { index: 1, refs: [payB], links: [], order: 'order:42' },
  ]);
  assert.deepEqual(calls[0].targets, ['order:41', 'order:42']);
  assert.deepEqual(calls[2].targets, ['order:42']);
  assert.deepEqual(calls[3].records[0], { index: 0, refs: [refund], links: [payB], order: 'order:42' });
  assert.deepEqual(citations.map(c => [c.ref, c.order, c.side, c.index]), [
    [payA, 'order:41', null, 0], ['order:43', 'order:43', null, 1], [event, 'order:42', null, 2],
    ['ga4:2026-10-01', null, null, 3], [msg, 'order:43', 0, 0],
  ]);
  assert.equal(citations[0].proposal, second.notes[0].seq);
  assert.equal(citations[0].call, second.calls[0].seq);
  assert.deepEqual(citations[0].returns, [0, 6].map(i => ({
    call: calls[i].call, outcome: calls[i].outcome, index: 0,
  })));
  assert.deepEqual(citations[1].returns, []); // A message mentions 43, but no order 43 was returned.
  assert.deepEqual([calls[0].send, calls[0].call, calls[0].outcome], [first.seq, first.calls[0].seq, first.calls[0].outcome]);
  assert.deepEqual(calls[0].included_in, [second.seq]);
  assert.deepEqual(calls[0].replies, [second.reply]);
  assert.deepEqual(calls[6].requested, [{ ref: payA, order: 'order:41' }]);
  assert.equal(calls[6].delivery, 'unmatched');
  assert.deepEqual(calls[6].included_in, []);
  assert.equal(calls[6].returned, true);
  assert.deepEqual(calls[7].targets, ['order:41', 'order:42']);
  assert.deepEqual(calls[7].records, []);
  assert.equal(calls[8].aggregate, true);
  assert.deepEqual(calls[8].targets, []);
  assert.doesNotMatch(JSON.stringify(attempt.associations), /later price|private reasoning|order 41|cursor/);
});

test('order navigation keeps repeated results, verified requests and multi-order totals distinct', t => {
  const source = evidenceFixture(t, [
    ['wc_list_orders', {}, [{ id: 41, transaction_id: payA }, { id: 42, transaction_id: payB }]],
    ['fetch_payment', { payment_id: payA }, { id: payA }],
    ['fetch_payment', { payment_id: payA }, { id: payA }, false],
    ['price_orders', { effects: plan.effects }, { recoverable: { orders: 1 }, targeted_orders: 2 }],
  ]);
  const history = turnHistory(source), html = traceExplorer(history, '');
  const detail = id => html.split('class="step" id="' + id + '"')[1].split('class="step"')[0];
  const one = detail('order-41'), two = detail('order-42');
  assert.match(one, /href="#a1-e5">fetch_payment · call 5 · result 6[\s\S]*Included in verified requests · <a href="#a1-e11">event 11[\s\S]*href="#a1-e7">fetch_payment · call 7 · result 8[\s\S]*Not found in the next verified request/);
  assert.match(one, /href="#a1-e15">Proposal · cited pay_aaaa[\s\S]*href="#a1-e5">result 6 · row 1[\s\S]*href="#a1-e7">result 8 · row 1/);
  assert.match(two, /Returned · row 2 · order:42/);
  assert.doesNotMatch(two, /fetch_payment|pay_aaaa/);
  for (const page of [one, two]) assert.match(page, /href="#a1-e9">price_orders[\s\S]*Aggregate context/);
  for (const id of ['a1-e5', 'a1-e7', 'a1-e11', 'a1-e15']) assert.match(detail(id), /href="#order-41"/);
  assert.match(detail('order-43'), /Proposal · cited order:43[\s\S]*No matching return established/);
});

test('restarts retain unanswered requests without carrying payment links or citations across heads', t => {
  const prior = evidenceFixture(t, [['wc_list_orders', {}, [{ id: 41, transaction_id: payA }]]],
    { noProposal: true, unanswered: payA });
  const source = evidenceFixture(t, [['fetch_payment', { payment_id: payA }, { id: payA }]], { prior });
  const history = turnHistory(source, prior);
  const [a, b] = history.attempts.map(x => x.associations);
  const html = traceExplorer(history, '');
  const detail = id => html.split('class="step" id="' + id + '"')[1].split('class="step"')[0];
  assert.match(detail('order-41'), /Attempt 1[\s\S]*href="#a1-e3"[\s\S]*href="#a1-e5"[\s\S]*No outcome recorded[\s\S]*Attempt 2/);
  assert.doesNotMatch(detail('order-41'), /href="#a2-e3"/);
  assert.match(detail('order-context'), /href="#a2-e3">fetch_payment/);
  assert.deepEqual([a.head, b.head], [prior.head, source.head]);
  assert.equal(a.calls[0].call, b.calls[0].call);
  assert.deepEqual(a.citations, []);
  assert.deepEqual(a.calls[1].targets, ['order:41']);
  assert.equal(a.calls[1].outcome, null);
  assert.equal(a.calls[1].status, 'missing_outcome');
  assert.equal(a.calls[1].returned, false);
  assert.deepEqual(a.calls[1].records, []);
  assert.deepEqual(a.calls[1].included_in, []);
  assert.equal(b.calls[0].records[0].order, null);
  assert.equal(b.citations[0].order, null);
  assert.deepEqual(b.calls[0].targets, []);
});

test('conflicting anchors, free text and shared times cannot assign a payment to a target', t => {
  const source = evidenceFixture(t, [
    ['wc_list_orders', {}, [{ id: 41, transaction_id: payA }, { id: 99, transaction_id: payA }]],
    ['fetch_order_payments', { order_id: razor }, { items: [{ id: payA, order_id: razor, created_at: 42 }] }],
    ['list_messages', {}, { items: [{ id: msg, text: 'order:42', created_at: 42 }] }],
  ]);
  const { calls, citations } = turnHistory(source).attempts[0].associations;
  assert.deepEqual(calls[0].targets, ['order:41']);
  assert.deepEqual(calls[1].targets, []);
  assert.deepEqual(calls[2].targets, []);
  assert.equal(citations[0].order, null);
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

function previewFixture(t, calls) {
  const { source } = fixture(t, { record(log, [intent]) {
    log.append('send_intent', { ...intent, turn: 1 });
    reply(log, 1);
    for (const [tool, result, extra] of calls) {
      const { seq } = log.append('call_intent', { turn: 1, tool, arguments: '{}' });
      log.append('call_outcome', { intent: seq, result, result_sha256: sha256(result), shown: true, ran: true, ...extra });
    }
  } });
  const original = readFileSync(source.path);
  const html = traceExplorer(turnHistory(source), '');
  assert.deepEqual(readFileSync(source.path), original);
  const steps = /<ol class="turn-steps">(.+?)<\/ol>/.exec(html)[1];
  return { html, previews: [...steps.matchAll(/<a href="([^"]+)">([^<]*)<small>([^<]+)<\/small>/g)]
    .map(([, href, name, facts]) => [href, name, facts]) };
}

test('previews link repeated calls to their masked results and measure the original UTF-8 page', t => {
  const tool = 'list_messages';
  const page = JSON.stringify({ result: { items: [{ text: '₹15', email: 'alex@example.org' }] }, cursor: 'next' });
  const empty = '{"result":{"items":[]}}';
  const { previews, html } = previewFixture(t, [[tool, page, { latency_ms: 0 }], [tool, empty]]);
  assert.deepEqual(previews, [
    ['#a1-e3', tool, 'Successful call · event 3 · 0 ms · ' + Buffer.byteLength(page) + ' bytes (UTF-8) · 1 record returned'],
    ['#a1-e5', tool, 'Empty page · event 5 · ' + Buffer.byteLength(empty) + ' bytes (UTF-8) · 0 records returned'],
  ]);
  assert.match(html, /id="a1-e3"[\s\S]*Full tool result · display copy[\s\S]*a•+@example.org[\s\S]*id="a1-e5"/);
  assert.doesNotMatch(html, /alex@example/);
});

test('counts use returned records, excluding totals, nested items and aggregate order counts', t => {
  const { previews } = previewFixture(t, [
    ['search_plugin_issues', { total_count: 40, items: [{ id: 1 }, { id: 2 }] }],
    ['ga4_run_report', { rowCount: 31, rows: [{ metricValues: [] }] }],
    ['ga4_run_report', { kind: 'analyticsData#runReport', dimensionHeaders: [], metricHeaders: [] }],
    ['wc_list_orders', []], ['list_deploys', [{ id: 4 }]],
    ['wc_get_order', { order: { id: 2, line_items: [{}, {}] }, notes: [] }],
    ['fetch_payment', { id: 'pay_test', status: 'failed' }],
    ['compare_records', { rows: [{ orders: 20 }] }], ['propose', { kind_of_action: 'ask', targeted_orders: 10 }],
  ].map(([name, result]) => [name, JSON.stringify({ result })]));
  assert.deepEqual(previews.map(([, , facts]) => /(\d+) records? returned/.exec(facts)?.[1]),
    ['2', '1', '0', '0', '1', '1', '1', '1', undefined]);
  assert.match(previews[6][2], /^Successful call/); // A payment status is independent of call status.
  assert.match(previews[8][2], /^Successful call/);
});

test('ambiguous and malformed results retain their byte size without inventing a status or a count', t => {
  const { previews } = previewFixture(t, ['', '{bad', '{}', '{"result":null}', '{"result":{"items":[null]}}',
    '{"result":{"items":[],"items":[]}}', '{"result":{"items":[]},"error":{"code":"bad"}}']
    .map(text => ['fetch_all_payments', text, { latency_ms: -1 }]));
  for (const [, , facts] of previews) assert.match(facts, /^Unavailable · event \d+ · \d+ bytes \(UTF-8\)$/);
  assert.match(previews[0][2], /· 0 bytes/);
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
  const html = traceExplorer(turnHistory(source), '');
  assert.match(html, /<small>Refused · event 3 · \d+ bytes[\s\S]*<small>Failed · event 5 · \d+ bytes/);
  assert.match(html, /wait<small>Failed · event \d+<\/small>[\s\S]*propose<small>Unavailable · event \d+<\/small>/);
  assert.equal(last.calls[1].added_to_history, null);
});

test('inspector highlights the delta, folds repeated history and shows verified restrictions and provenance', t => {
  const { source, first } = fixture(t, { record(log, intents, second) {
    investigation(log, intents);
    const appended = [{ role: 'user', content: 'Only this addition' }];
    const payload = JSON.stringify({ ...second, messages: [...second.messages, ...appended] });
    log.append('send_intent', { turn: 3, send: 3, forced: true, new_messages: appended,
      request_sha256: sha256(payload), request_bytes: Buffer.byteLength(payload) });
  } });
  const history = turnHistory(source);
  const [a, b, c] = history.attempts[0].invocations;
  assert.deepEqual(a.request.body, first);
  assert.equal(b.request.context.schemasRepeated, false);
  assert.equal(c.request.context.schemasRepeated, true);
  assert.equal(c.request.context.choiceRepeated, true);
  const html = traceExplorer(history, '');
  assert.match(html, /<summary>Inputs<\/summary>[\s\S]*Trigger and new messages[\s\S]*21 tool schemas/);
  assert.match(html, /1 tool schema in request order[\s\S]*Tool choice · Changed[\s\S]*propose/);
  assert.match(html, /<details><summary>System prompt[\s\S]*Full request JSON/);
  assert.match(html, /Only this addition[\s\S]*<details data-earlier="3"><summary>Earlier messages · 3/);
  const blocks = [{}, {}, {}], panel = { dataset: { earlier: '3' }, open: true, querySelectorAll: () => blocks,
    nextElementSibling: { querySelector: () => ({ textContent: JSON.stringify(c.request.body) }) } };
  const explorer = { querySelectorAll: selector => selector === 'details[data-earlier]' ? [panel] : [],
    classList: { toggle() {} } };
  runInNewContext(traceScript, { document: { querySelector: selector => selector === '.explorer' ? explorer : null }, location: { hash: '' },
    matchMedia: () => ({ addEventListener() {} }), addEventListener() {} });
  panel.ontoggle();
  assert.deepEqual(blocks.map(pre => JSON.parse(pre.textContent)), b.request.body.messages.slice(2));
  for (const role of ['System', 'User', 'Assistant', 'Tool'])
    assert.ok(html.includes(`class="trace-message ${role.toLowerCase()}"><strong>${role}</strong>`));
  assert.match(html, /<summary>Metadata[\s\S]*Request settings[\s\S]*max_completion_tokens/);
  assert.ok(html.includes(a.request.recorded.request_sha256));
  assert.match(html, /Verified before redaction/);
  assert.doesNotMatch(html, /Reply truncated|person@example|private reasoning|dev-12/);
});

test('tool tables retain the complete masked envelope and call identity in both views', t => {
  const content = JSON.stringify({ result: { items: [{ email: 'alex@example.org', value: 0 }] }, note: 'page one', cursor: 'more' });
  const next = [delta[0], { ...delta[1], content }, delta[2]];
  const { source } = fixture(t, { next, record(log, [first, second]) {
    log.append('send_intent', { ...first, turn: 1 });
    reply(log, 1);
    call(log, 't1', content);
    log.append('send_intent', { ...second, turn: 2 });
  } });
  const html = traceExplorer(turnHistory(source), '');
  assert.equal(html.split('<table>').length - 1, 2);
  assert.match(html, /<\/table>[\s\S]*page one[\s\S]*more[\s\S]*Full tool result/);
  assert.match(html, /a•+@example.org[\s\S]*Full tool result · display copy[\s\S]*page one[\s\S]*more/);
  assert.match(html, /Call ID · t1[\s\S]*Full tool message · display copy[\s\S]*page one[\s\S]*Full request JSON/);
  assert.doesNotMatch(html, /alex@example/);
});

test('the selected call displays times beside masked wire text without changing the request or log', t => {
  const args = '{ "from": 1735689600, "to": 1735711200 }';
  const result = '{"result":{"items":[{"created_at":1735689600,"email":"alex@example.org"}]}}';
  const { source, first } = fixture(t, { record(log, [intent]) {
    log.append('send_intent', { ...intent, turn: 1 });
    reply(log, 1);
    const { seq } = log.append('call_intent', { turn: 1, tool: 'fetch_all_payments', arguments: args });
    log.append('call_outcome', { intent: seq, result, result_sha256: sha256(result), shown: true, ran: true });
  } });
  const bytes = readFileSync(source.path);
  const history = turnHistory(source);
  const [send] = history.attempts[0].invocations;
  assert.equal(JSON.stringify(send.request.body), JSON.stringify(first));
  const html = traceExplorer(history, '');
  assert.match(html, /Call event 3[\s\S]*Requested elapsed · 6 h[\s\S]*items\[0\]\.created_at/);
  assert.ok(html.includes(args.replaceAll('"', '&quot;')));
  assert.match(html, /Full tool result · display copy[\s\S]*a•+@example.org/);
  assert.doesNotMatch(html, /alex@example/);
  assert.deepEqual(readFileSync(source.path), bytes);
  send.request.body = null;
  assert.doesNotMatch(traceExplorer(history, ''), /Call times|Requested elapsed/);
});

test('a withheld verified body cannot fall back to unfiltered recorded messages', t => {
  const next = [{ role: 'user', content: 'Bearer fictional_token_for_testing' }];
  const { source } = fixture(t, { next, record: investigation });
  const html = traceExplorer(turnHistory(source), '');
  assert.match(html, /Verified request withheld by the privacy check/);
  assert.doesNotMatch(html, /fictional_token/);
});

test('reasoning availability comes from recognized reply fields independently of token usage', () => {
  const secret = 'fictional-hidden-start middle-private-fragment hidden-end';
  const reply = message => ({ choices: [{ message }] });
  const publicReply = { role: 'assistant', content: 'A public reply' };
  const cases = [
    [reply({ ...publicReply, reasoning: secret }), 'excluded'],
    [reply({ content: null, reasoning_content: secret }), 'excluded'],
    [reply({ ...publicReply, reasoning_content: '', reasoning: secret }), 'excluded'],
    [reply(publicReply), 'absent'],
    [reply({ ...publicReply, reasoning: '', reasoning_content: null }), 'absent'],
    [reply({ content: null, tool_calls: [{ function: { name: 'read', arguments: '{}' } }] }), 'absent'],
    [reply({ refusal: 'Declined' }), 'absent'],
    [undefined, 'unknown'], [null, 'unknown'], [{ choices: [] }, 'unknown'],
    [{ choices: { 0: { message: publicReply } } }, 'unknown'],
    [{ choices: [{ message: publicReply }, { message: { reasoning: secret } }] }, 'unknown'],
    [reply({}), 'unknown'], [reply(secret), 'unknown'], [reply({ content: [secret] }), 'unknown'],
    [reply({ ...publicReply, role: 'user' }), 'unknown'],
    [reply({ ...publicReply, reasoning_content: { text: secret } }), 'unknown'],
    [reply({ ...publicReply, reasoning_details: [{ text: secret }] }), 'unknown'],
    [reply({ tool_calls: [null] }), 'unknown'],
  ];
  for (const [response, expected] of cases) {
    assert.equal(recordedOutput({ response }).reasoningStatus, expected);
    for (const tokens of [0, 37, -1, secret]) {
      const usage = { completion_tokens_details: { reasoning_tokens: tokens, reasoning: secret } };
      const output = recordedOutput({ response: { ...response, usage } });
      assert.equal(output.reasoningStatus, expected);
      assert.equal(output.reasoning_tokens, [0, 37].includes(tokens) ? tokens : undefined);
      const html = inspector({}, { output, attempts: [] });
      assert.match(html, { excluded: /excluded by review policy/, absent: /no reasoning text in the recognized fields/,
        unknown: /Reasoning text availability is unknown/ }[expected]);
      assert.match(html, /reasoning token count in Metadata measures usage/);
      const display = JSON.stringify(output) + html;
      assert.doesNotMatch(display, /fictional-hidden|middle-private|hidden-end|reasoning_content|reasoning_details/);
      assert.ok(!display.includes(sha256(secret)));
    }
  }
});

test('reply fields are allowlisted, token caps do not prove truncation, and failed sends retain reservations', t => {
  const { source } = fixture(t, { record(log, [first, second]) {
    log.append('send_intent', { ...first, turn: 1, t_ms: 12 });
    log.append('send_attempt', { intent: 1, attempt: 1, http_status: 200, reserved_micros: 1234, settled_micros: 0 });
    log.append('send_outcome', { intent: 1, latency_ms: 80, backoff_ms: 0, t_ms: 92, response: {
      prompt_text: 'private prompt', model: 'fixture-model',
      usage: { prompt_tokens: 12, completion_tokens: 65, total_tokens: 77, prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens_details: { reasoning_tokens: 37, reasoning: 'private usage' } },
      choices: [{ finish_reason: 'length', message: { content: '<script>alex@example.org</script>',
        reasoning: 'private reasoning', reasoning_content: 'private scratchpad', tool_calls: [
          { id: 'c', function: { name: 'propose', arguments: '{}', reasoning: 'private tool' } }] } }],
    } });
    const next = log.append('send_intent', { ...second, turn: 2 });
    log.append('send_attempt', { intent: next.seq, attempt: 1, reserved_micros: 888, settled_micros: null });
  } });
  const html = traceExplorer(turnHistory(source), '');
  assert.match(html, /&lt;script&gt;a•••••@example.org[\s\S]*Reply truncated/);
  assert.match(html, /Reasoning tokens<\/dt><dd>37[\s\S]*Output limit \(tokens\)<\/dt><dd>8192/);
  assert.match(html, /Reasoning text was recorded and is excluded by review policy[\s\S]*Reasoning text availability is unknown[\s\S]*No reply recorded/);
  assert.ok(!html.includes(sha256('private scratchpad')));
  assert.match(html, /Latency \(ms\)<\/dt><dd>80[\s\S]*Reserved \(µUSD\)<\/dt><dd>1234[\s\S]*Settled \(µUSD\)<\/dt><dd>0/);
  assert.match(html, /No reply recorded[\s\S]*Reserved \(µUSD\)<\/dt><dd>888[\s\S]*Settled \(µUSD\)<\/dt><dd>Unavailable/);
  assert.equal(html.split('Reply truncated').length, 2);
  assert.doesNotMatch(html, /private |reasoning_content|alex@example|<script>/);
});

test('shortening stays independent and shows original and recorded proposal without private or later fields', t => {
  const { source } = fixture(t, {
    change: ({ pin, header }) => { header.harness_version = pin.harness_version = 'a'.repeat(64); },
    record(log) {
      log.append('send_intent', { turn: 1, send: 1, new_messages: [{ role: 'user', content: 'trigger' }] });
      reply(log, 1);
      const parent = log.append('call_intent', { turn: 1, tool: 'propose', arguments: '{"summary":"long version"}' });
      const s = log.append('send_intent', { purpose: 'shorten_summary', turn: 1, send: 2, try: 1,
        new_messages: [{ role: 'user', content: 'Shorten this', reasoning: 'private input' }] });
      log.append('send_outcome', { intent: s.seq, response: { choices: [{ message: { content: 'brief' } }] } });
      log.append('call_outcome', { intent: parent.seq, ran: true, shown: false, result, result_sha256: sha256(result) });
      log.append('proposal', { turn: 1, intent: parent.seq, arguments: { summary: 'brief' }, summary_shortened: { accepted: true } });
      log.append('priced_proposal', { hidden: 'later price' });
      log.append('decision', { hidden: 'later decision' });
    },
  });
  const html = traceExplorer(turnHistory(source), '');
  assert.match(html, /Proposal before shortening[\s\S]*long version[\s\S]*Recorded proposal after shortening[\s\S]*brief/);
  assert.match(html, /Summary shortening · try 1[\s\S]*Recorded additions only[\s\S]*Shorten this[\s\S]*brief/);
  assert.doesNotMatch(html, /private input|later price|later decision|Full request JSON/);
  assert.match(html, /Output limit \(tokens\)<\/dt><dd>Unavailable/);
});
