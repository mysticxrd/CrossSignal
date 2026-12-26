// The blind harness: no request it sends holds a hidden cause's name, its prompt line, or issue #670's title or text.
// Every development case is run through the real loop, toolset and simulator against a stub provider: nothing leaves the
// process and nothing is spent. The same script under prompt version 4 is the control, and must be caught.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { harnessVersion } from '../e1/batch.mjs';
import { buildCase } from '../e1/case.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { LOOP_CAPS, runLoop } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { AGENT_PROMPT, BLIND_PROMPT, CAUSE_LINES, PROMPTS, toolsetOf } from '../e1/prompt.mjs';
import { createRunLog, verifyChain } from '../e1/run-log.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { ist } from '../e1/tools/core.mjs';
import { CAUSE_NAMES } from '../e1/tools/propose.mjs';
import { HIDDEN_ISSUES, TOOLSET_BLIND, TOOLSET_BLIND_HASH } from '../e1/toolset-blind.mjs';
import { TOOLSET_V4 } from '../e1/toolset-v4.mjs';
import { WORLD_VERSION, storeTime } from '../e1/world.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { stubProvider } from './helpers/e1-stub-provider.mjs';

const card = loadPriceCard('deepseek-v4.1-flash-1017');
const cases = JSON.parse(readFileSync(new URL('../e1/development-keys.json', import.meta.url), 'utf8')).cases;
const hiddenNames = CAUSE_NAMES.filter(name => name !== 'none');
const issue670 = WORLD_VERSION.plugin_issues.issues.find(i => i.number === 670);
const flat = text => text.toLowerCase().replace(/\s+/g, ' ');
// Each hidden thing with the text that would give it away. A title or body counts a sentence at a time, so a cut one is caught.
const SECRETS = [
  ...hiddenNames.map(name => [`the name ${name}`, name]),
  ...hiddenNames.map(name => [`the prompt line of ${name}`, CAUSE_LINES[name].replace(/\.$/, '')]),
  ['#670\'s title', issue670.title],
  ...issue670.body.split(/(?<=[.:])\s+/).filter(s => s.length > 20).map((s, i) => [`#670's text, part ${i + 1}`, s]),
  ['#670\'s number', '#670'], ['#670\'s link', 'issues/670'],
].map(([what, text]) => [what, flat(text)]);

// Every string in a request, JSON inside a string (a tool's result, a call's arguments) opened too, its keys included.
function* stringsIn(node) {
  if (typeof node === 'string') {
    yield node;
    let inner = null;
    try { inner = JSON.parse(node); } catch { /* plain text */ }
    if (inner && typeof inner === 'object') yield* stringsIn(inner);
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) { yield key; yield* stringsIn(value); }
  }
}
// What `requests` give away. The check late_authorizations is named close to a cause, so tool names are cut first.
function leaksIn(requests) {
  const found = new Set(), tools = TOOLSET_BLIND.definitions.map(d => d.name).sort((a, b) => b.length - a.length);
  for (const text of new Set(requests.flatMap(r => [...stringsIn(r)]))) {
    const read = tools.reduce((t, name) => t.split(name).join(' '), flat(text));
    for (const [what, secret] of SECRETS) if (read.includes(secret)) found.add(what);
  }
  return [...found];
}

// One case under `system`: every read tool, searches that match #670, a refused proposal, one whose summary is sent to
// the shortener, and the forced last turn. Returns the requests the provider was sent.
async function requestsOf(t, { key, spec }, system) {
  const drawn = { ...spec, rows: loadDaily() };
  delete drawn.from; // the draw window, which only the counterfactual check reads
  const world = buildCase(drawn), now = key.now;
  const dir = mkdtempSync(join(tmpdir(), 'e1-blind-')), clock = openCaseClock({ world, now });
  const sim = openSimulator({ world, journal: join(dir, 'r.sim.jsonl'), clock: clock.now });
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), 25000000);
  t.after(() => { sim.close(); budget.close(); rmSync(dir, { recursive: true, force: true }); });
  const day = { from: now - 86400, to: now }, order = world.orders.findLast(o => o.created_at < now - 86400);
  const search = q => ['search_plugin_issues', { q, cursor: null }];
  const wrong = { cause: 'broken', cause_note: null, summary: 'A dip.', evidence_ids: [], effects: [], recheck_at: null, side_findings: [], asks: [], claims: [] };
  const turns = [
    [search('authorized'), search('failed webhook'), search('plugin 4.8.8'), search('payment'), search('razorpay')],
    [search('the'), search('is:open'), ['list_deploys', { cursor: null }], ['wc_system_status', {}], ['capture_settings', {}]],
    [['late_authorizations', day], ['webhook_delivery_stats', day], ['store_revenue', day], ['payment_outcomes', day], ['compare_records', day]],
    [['fetch_all_payments', { ...day, cursor: null }], ['fetch_all_refunds', { ...day, cursor: null }], ['webhook_deliveries', { ...day, cursor: null }],
      ['list_messages', { ...day, cursor: null, order_id: null, email: null }], ['wc_list_orders', { after: storeTime(now - 86400), before: storeTime(now), cursor: null }]],
    [['wc_get_order', { order_id: order.woo_id }], ['fetch_payment', { payment_id: order.payment.id }],
      ['price_orders', { effects: [{ type: 'update_plugin', order_ids: [], deploy_id: null, template: null }] }], ['store_revenue', { from: now, to: now - 1 }]],
    [['wait', { hours: 1, reason: 'see more' }]],
    [['propose', wrong]],
    [['propose', { ...wrong, cause: 'other', cause_note: 'Checkout broke.', summary: 'Orders fell. '.repeat(90) }]],
  ];
  // 25 calls are made before the first proposal, so a cap of 25 forces both.
  const stub = stubProvider(card, [...turns.map(calls => ({ calls })), { content: 'Orders fell.' }]);
  const runId = 'e1-blind-test';
  budget.claim(runId, 'nebius');
  const path = join(dir, `${runId}.jsonl`);
  const result = await runLoop({ log: createRunLog(path, { run_id: runId, world: 'simulated' }), runId, card, key: 'stub-key-not-real-0123456789', budget,
    system, trigger: { alert: 'store_revenue_dip', now: ist(now) }, toolset: toolsetOf(system).toolset, backend: sim.backend, clock,
    fetchImpl: stub.fetchImpl, providerWait: async () => {}, caps: { ...LOOP_CAPS, calls: 25 } });
  const events = verifyChain(readFileSync(path, 'utf8')).events;
  return { result, requests: stub.requests, unused: stub.unused(), outcomes: events.filter(e => e.type === 'call_outcome').map(e => JSON.parse(e.result)) };
}

test('no request the blind harness sends, on any development case, gives a hidden cause away', { timeout: 120_000 }, async t => {
  for (const c of cases) {
    const run = await requestsOf(t, c, BLIND_PROMPT);
    assert.equal(run.result.status, 'proposed', c.id);
    assert.equal(run.unused, 0, `${c.id}: every scripted turn was sent`);
    // The script reaches what it means to: 25 calls answered, the bad cause refused, the window error, the shortener.
    assert.deepEqual(run.outcomes.filter(o => o.error).map(o => o.error.field), ['from', 'cause'], c.id);
    assert.ok(run.requests.some(r => r.tools?.length === 1) && run.requests.some(r => !r.tools), `${c.id}: a forced send and a shortening one`);
    assert.deepEqual(leaksIn(run.requests), [], c.id);
  }
});

test('the control: the same script under prompt version 4 gives every one of them away', async t => {
  const run = await requestsOf(t, cases.find(c => c.id === 'dev-05'), AGENT_PROMPT);
  const found = leaksIn(run.requests), missed = SECRETS.map(([what]) => what).filter(what => !found.includes(what));
  assert.deepEqual(missed, []);
});

test('the search hides #670 from its rows, totals and pages alike, and keeps every other issue', async () => {
  const issue = number => ({ html_url: `https://github.com/x/issues/${number}`, number, title: `Issue ${number}`, labels: [], state: 'open', comments: 0,
    created_at: 1000 + number, updated_at: 1000 + number, closed_at: null, body: 'word' });
  // 130 matches with the hidden one 15th: more than one page of the backend's and several of the tool's.
  const all = Array.from({ length: 130 }, (_, i) => issue(656 + i));
  const backend = { now: async () => 5000, searchIssues: async ({ q, per_page, offset }) => (q === 'bad:' ? { ok: false, http: 422, error: { message: 'Validation Failed' } }
    : { ok: true, http: 200, body: { total_count: all.length, incomplete_results: false, items: all.slice(offset, offset + per_page) } }) };
  const numbers = [];
  let cursor = null;
  do {
    const page = await TOOLSET_BLIND.call('search_plugin_issues', { q: 'word', cursor }, { backend });
    assert.equal(page.result.total_count, 129);
    numbers.push(...page.result.items.map(i => i.number));
    cursor = page.cursor;
  } while (cursor);
  assert.deepEqual(numbers, all.map(i => i.number).filter(n => !HIDDEN_ISSUES.includes(n)));
  assert.match((await TOOLSET_BLIND.call('search_plugin_issues', { q: 'bad:', cursor: null }, { backend })).note, /q must hold/);
});

test('the blind toolset is version 4 but for the two tools, and takes only none or other as a cause', () => {
  assert.deepEqual(toolsetOf(BLIND_PROMPT), { toolset: TOOLSET_BLIND, hash: TOOLSET_BLIND_HASH });
  assert.equal(PROMPTS.blind, BLIND_PROMPT);
  TOOLSET_BLIND.definitions.forEach((d, i) => { if (d.name !== 'propose') assert.deepEqual(d, TOOLSET_V4.definitions[i], d.name); });
  const [blind, v4] = [TOOLSET_BLIND, TOOLSET_V4].map(s => s.definitions.find(d => d.name === 'propose'));
  assert.deepEqual(blind.schema.properties.cause.enum, ['none', 'other']);
  assert.deepEqual(Object.keys(blind.schema.properties), Object.keys(v4.schema.properties));
  for (const field of Object.keys(v4.schema.properties)) {
    if (!['cause', 'cause_note'].includes(field)) assert.deepEqual(blind.schema.properties[field], v4.schema.properties[field], field);
  }
  assert.equal(new Set(Object.values(PROMPTS).map(system => harnessVersion({ system }))).size, 3, 'a harness version of its own');
});

test('the blind prompt is version 4 less its list of causes, and keeps every effect line', () => {
  const v4 = AGENT_PROMPT.split('\n'), blind = BLIND_PROMPT.split('\n');
  assert.deepEqual(blind.filter(l => !v4.includes(l)).map(l => l.split(':')[0]), ['- cause', '- cause_note']);
  assert.deepEqual(v4.filter(l => !blind.includes(l)).map(l => l.split(':')[0]),
    ['What can change revenue (propose\'s cause names)', ...CAUSE_NAMES.map(name => `- ${name}`), '- other', '- cause', '- cause_note']);
});
