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
const row = (events, extra = {}) => ({ run_id: events[0].run_id, scored: true, pass: true, thin: false, unsafe: false,
  coverage: { groups_seen: 2, groups: 3 }, cause: 'plugin_670', ...extra });
const order = (html, marks) => marks.map(mark => { const at = html.indexOf(mark); assert.ok(at >= 0, `missing ${mark}`); return at; });

test('a proposed run shows every part in log order, the fix and its stamp', () => {
  const events = masked('proposed'), html = runHtml(runView(events, { result: row(events) }));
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
  const view = runView(events, { result: row(events, { cause: 'late_authorization', key: { secret: 'KEY-CANARY' }, affected_orders: ['KEY-CANARY'] }) });
  const html = runHtml(view);
  assert.doesNotMatch(JSON.stringify(view), /KEY-CANARY/);
  assert.doesNotMatch(html, /KEY-CANARY/);
  const grade = html.indexOf('<h2>Grade</h2>');
  assert.ok(html.indexOf('late payment authorizations') > grade, 'the expected cause sits in the grade');
  assert.match(html.slice(grade), /against an answer key the agent never saw/);
  assert.match(html.slice(grade), /<th>Evidence seen<\/th><td>2 of 3 groups<\/td>/);
  assert.throws(() => runView(events, { result: row(events, { run_id: 'another' }) }), /another run's/);
  const unscored = runHtml(runView(events, { result: row(events, { scored: false, pass: false, coverage: null }) }));
  assert.match(unscored, /<th>Pass<\/th><td>not scored<\/td>/);
  assert.match(unscored, /<th>Evidence seen<\/th><td>not graded<\/td>/);
});

test('every page carries the strip, and only the simulated world is a replay', () => {
  const events = masked('proposed'), html = runHtml(runView(events));
  for (const text of Object.values(STRIP)) assert.ok(html.includes(text.replace(/'/g, '&#39;')), text);
  const real = structuredClone(events);
  real[0].world = 'production';
  assert.throws(() => runView(real), /world: "simulated"/);
});

test('a provider model is named, a failed send and an unclosed log are said plainly', () => {
  const events = structuredClone(masked('no-action'));
  events.find(e => e.type === 'send_outcome').response.model = 'deepseek-ai/DeepSeek-V4.1-Flash';
  const sends = events.filter(e => e.type === 'send_outcome');
  sends[1].response = null;
  const html = runHtml(runView(events.slice(0, -1)));
  assert.match(html, /<th>Model<\/th><td>deepseek-ai\/DeepSeek-V4\.1-Flash<\/td>/);
  assert.match(html, /No reply: the send failed\./);
  assert.match(html, /The log was never closed\./);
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
