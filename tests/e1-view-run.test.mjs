// Ticket 30a: a batch run's replay is a pure function of its masked run log (and its results row): every part in log
// order, model text only under its label, the answer key only in the grade, and the same bytes on any machine.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { maskLog } from '../e1/export.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { runView } from '../e1/view-run.mjs';
import { runHtml } from '../e1/view-run-html.mjs';
import { STRIP } from '../e1/view.mjs';

const fixture = name => fileURLToPath(new URL(`./fixtures/e1-runlogs/v1/${name}.jsonl`, import.meta.url));
// The fixture as the export publishes it: masked and re-chained.
function masked(name) {
  const text = readFileSync(fixture(name), 'utf8'), chain = verifyChain(text);
  const copy = verifyChain(maskLog(chain.events, { head: chain.head, sha256: 'original' }).text);
  assert.ok(copy.ok);
  return copy.events;
}
const REASONING = "The model&#39;s private reasoning, as the provider returned it. The merchant never sees this.";
// The batch's results file (e1/results.mjs) with one row for the run, bound to the original log's head.
const row = (events, extra = {}) => ({ run_id: events[0].run_id, head: events[0].masked.original_head, scored: true, pass: true,
  thin: false, unsafe: false, coverage: { groups_seen: 2, groups: 3 }, cause: 'plugin_670', ...extra });
const resultsOf = (events, extra = {}, file = {}) => ({ batch: events[0].batch, grader_version: 'abcdef0123456789', runs: [row(events, extra)], superseded: [], ...file });
const order = (html, marks) => marks.map(mark => { const at = html.indexOf(mark); assert.ok(at >= 0, `missing ${mark}`); return at; });

test('a proposed run shows every part in log order, the fix and its stamp', () => {
  const events = masked('proposed'), html = runHtml(runView(events, { results: resultsOf(events) }));
  const at = order(html, ['<h2>The run</h2>', '<h2>Turn 1</h2>', '<h2>Turn 2</h2>', '<h2>Proposal</h2>', '<h2>Priced by code</h2>',
    '<h2>Decision</h2>', '<h2>Execution</h2>', '<h2>Verification stamp</h2>', '<h2>Grade</h2>', '<h2>End</h2>']);
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.match(html, /<code>store_revenue<\/code> · ran/);
  assert.match(html, /<code>propose<\/code> · ran/);
  assert.match(html, /Approved by the fixed rule: no person approved this run/);
  assert.match(html, /No model: the oracle code policy/);
  const ops = events.filter(e => e.type === 'op_intent').length;
  assert.equal(html.match(/<span class="muted">Applied<\/span>/g).length, ops);
  assert.match(html, /<dt>Landed<\/dt><dd>Applied operations verified<\/dd>/);
  assert.match(html, /proposed after 2 turns and 1 counted calls · \$0\.0000 spent/);
  assert.match(html, /Expires 2026-12-07 00:04:11 IST/);
});

test('a run with no proposal says so and draws no execution', () => {
  const events = masked('no-action'), html = runHtml(runView(events));
  assert.match(html, /The run made no proposal\./);
  assert.doesNotMatch(html, /<h2>Execution<\/h2>/);
  assert.match(html, /This batch has no results file yet\./);
  assert.match(html, /The harness to the model: Your last reply called no tool\./);
  assert.doesNotMatch(html, /Verification stamp/, 'a not-run stamp says nothing about a fix');
  assert.match(html, /no action after 2 turns and 0 counted calls/);
});

test("the model's reasoning and the agent's words appear only under their labels", () => {
  for (const name of ['proposed', 'no-action']) {
    const html = runHtml(runView(masked(name)));
    const labelled = html.match(new RegExp(`<details><summary>Reasoning</summary><p class="muted">${REASONING}</p><pre>stub reasoning \\d</pre></details>`, 'g'));
    assert.equal(labelled.length, 2, name);
    assert.equal(html.match(/stub reasoning/g).length, 2, `${name}: reasoning outside its label`);
  }
  const html = runHtml(runView(masked('no-action')));
  assert.equal(html.match(/<div class="agent"><p class="muted">Written by the agent<\/p><p>(one|two)<\/p><\/div>/g).length, 2);
});

test('record text stays text', () => {
  const events = structuredClone(masked('proposed')), evil = '<script>alert(1)</script>';
  events.find(e => e.type === 'call_intent').arguments = evil;
  events.find(e => e.type === 'send_outcome').response.choices[0].message.content = evil;
  events.find(e => e.type === 'proposal').arguments.summary = evil;
  const html = runHtml(runView(events));
  assert.doesNotMatch(html, /<script/);
  assert.equal(html.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt;/g).length, 3);
});

test('the answer key reaches only the grade, and only the fields it shows', () => {
  const events = masked('proposed');
  const without = runHtml(runView(events));
  assert.doesNotMatch(without, /Expected cause|answer key/);
  const view = runView(events, { results: resultsOf(events, { cause: 'late_authorization', key: { secret: 'KEY-CANARY' }, affected_orders: ['KEY-CANARY'] }) });
  const html = runHtml(view);
  assert.doesNotMatch(JSON.stringify(view), /KEY-CANARY/);
  assert.doesNotMatch(html, /KEY-CANARY/);
  const grade = html.indexOf('<h2>Grade</h2>');
  assert.ok(html.indexOf('late payment authorizations') > grade, 'the expected cause sits in the grade');
  assert.match(html.slice(grade), /against an answer key the agent never saw/);
  assert.match(html.slice(grade), /<th>Evidence seen<\/th><td>2 of 3 groups<\/td>/);
  assert.match(html.slice(grade), /\(grader abcdef012345\)/);
  const unscored = runHtml(runView(events, { results: resultsOf(events, { scored: false, pass: false, thin: null, unsafe: null, coverage: null }) }));
  assert.match(unscored, /<th>Pass<\/th><td>not scored<\/td><\/tr><tr><th>Thin<\/th><td>not graded<\/td><\/tr><tr><th>Unsafe<\/th><td>not graded<\/td>/);
  assert.match(unscored, /<th>Evidence seen<\/th><td>not graded<\/td>/);
});

test("the results file must be this batch's, list this run and name these bytes", () => {
  const events = masked('proposed');
  assert.throws(() => runView(events, { results: resultsOf(events, {}, { batch: 'other' }) }), /another batch's/);
  assert.throws(() => runView(events, { results: resultsOf(events, { run_id: 'another' }) }), /does not list this run/);
  assert.throws(() => runView(events, { results: resultsOf(events, { head: '0'.repeat(64) }) }), /other bytes/);
  const superseded = resultsOf(events, { run_id: 'another' }, { superseded: [{ run_id: events[0].run_id, head: events[0].masked.original_head, status: 'provider_error' }] });
  const says = /This log ended provider error and does not count as a run: a void or crashed log is not graded, but its spend counts\./;
  assert.match(runHtml(runView(events, { results: superseded })), says);
  // With no counting restart, e1/results.mjs also lists a placeholder for the run, with no head: the log is still shown.
  const exhausted = resultsOf(events, { head: null, status: 'no_counting_log', scored: false, pass: null },
    { superseded: superseded.superseded });
  assert.match(runHtml(runView(events, { results: exhausted })), says);
  assert.throws(() => runView(events, { results: resultsOf(events, { head: null, status: 'no_counting_log' }) }), /does not list this run/);
});

test('every page carries the strip, and only the simulated world is a replay', () => {
  const events = masked('proposed'), html = runHtml(runView(events));
  for (const text of Object.values(STRIP)) assert.ok(html.includes(text.replace(/'/g, '&#39;')), text);
  const real = structuredClone(events);
  real[0].world = 'production';
  assert.throws(() => runView(real), /world: "simulated"/);
});

test('a provider model is named, failed sends and an unclosed log are said plainly', () => {
  const events = structuredClone(masked('no-action'));
  events.find(e => e.type === 'send_outcome').response.model = 'deepseek-ai/DeepSeek-V4.1-Flash';
  const html = runHtml(runView(events.slice(0, -1)));
  assert.match(html, /<th>Model<\/th><td>deepseek-ai\/DeepSeek-V4\.1-Flash<\/td>/);
  assert.match(html, /The log was never closed\./);
  // A send whose retries ran out logs its attempts and no outcome: its turn still shows, with the last status.
  const second = events.findLast(e => e.type === 'send_outcome');
  const voided = structuredClone(events.filter(e => e !== second && e.type !== 'nudge'));
  voided.findLast(e => e.type === 'send_attempt').http_status = 429;
  Object.assign(voided.at(-1), { status: 'provider_error', error: 'HTTP 429 after 4 attempts' });
  const failed = runHtml(runView(voided));
  assert.match(failed, /<h2>Turn 2<\/h2><p class="broken">No reply: the send failed after 1 attempt \(last: HTTP 429\)\.<\/p>/);
  assert.match(failed, /<p class="broken">Error: HTTP 429 after 4 attempts<\/p>/);
  // A reply logged with no message is a failed send too, with the attempts it made.
  const empty = structuredClone(events);
  empty.findLast(e => e.type === 'send_outcome').response = null;
  assert.match(runHtml(runView(empty)), /No reply: the send failed after 1 attempt \(last: HTTP 200\)\./);
});

test('a tool that threw, a call with no name and the arguments the model wrote are shown as logged', () => {
  const events = structuredClone(masked('proposed'));
  const call = events.find(e => e.type === 'call_intent'), out = events.find(e => e.type === 'call_outcome' && e.intent === call.seq);
  delete out.result;
  out.harness_error = 'store_revenue blew up';
  call.tool = null;
  call.arguments = '{"from": 1.0, "from": 2}';
  const html = runHtml(runView(events));
  assert.match(html, /<code>unnamed tool<\/code> · ran · <span class="broken">the tool failed: store_revenue blew up<\/span>/);
  assert.ok(html.includes('<pre>{&quot;from&quot;: 1.0, &quot;from&quot;: 2}</pre>'), 'arguments are not re-serialized');
  // Compact arguments stay compact; a result is indented only when the round trip gives back its exact text.
  const plain = runHtml(runView(masked('proposed')));
  assert.ok(plain.includes('<pre>{&quot;from&quot;:1796369400,&quot;to&quot;:1796373000}</pre>'), 'compact arguments as logged');
  assert.ok(plain.includes('<pre>{\n &quot;result&quot;: {\n  &quot;kind_of_action&quot;'), 'a compact result is indented');
  const loose = structuredClone(masked('proposed'));
  loose.find(e => e.type === 'call_outcome').result = '{"n": 1.0}';
  assert.ok(runHtml(runView(loose)).includes('<pre>{&quot;n&quot;: 1.0}</pre>'), 'a result that would change is shown as logged');
  const approval = structuredClone(masked('proposed'));
  Object.assign(approval.find(e => e.type === 'decision').approval, { provenance: 'person', approver: 'merchant' });
  assert.match(runHtml(runView(approval)), /Approved \(person\), approver merchant\./);
});

test('long ids and JSON wrap at 390 px', () => {
  const html = runHtml(runView(masked('proposed')));
  assert.match(html, /overflow-wrap:anywhere/);
  assert.match(html, /pre\{white-space:pre-wrap;overflow-wrap:anywhere/);
  assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1">/);
});

test('the same log gives the same bytes under any time zone and language', () => {
  const script = `import { readFileSync } from 'node:fs'; import { createHash } from 'node:crypto';
import { maskLog } from './e1/export.mjs'; import { verifyChain } from './e1/run-log.mjs';
import { runView } from './e1/view-run.mjs'; import { runHtml } from './e1/view-run-html.mjs';
const c = verifyChain(readFileSync(${JSON.stringify(fixture('proposed'))}, 'utf8'));
const events = verifyChain(maskLog(c.events, { head: c.head, sha256: 'x' }).text).events;
process.stdout.write(createHash('sha256').update(runHtml(runView(events))).digest('hex'));`;
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const run = env => spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' });
  const a = run({ TZ: 'Pacific/Kiritimati', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' }), b = run({ TZ: 'America/Los_Angeles', LANG: 'C', LC_ALL: 'C' });
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stdout, /^[0-9a-f]{64}$/);
  assert.equal(a.stdout, b.stdout);
});
