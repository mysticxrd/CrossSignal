import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { freezeNow } from '../e1/trigger.mjs';
import { CAPS, NOTES, createToolset, defineTool, note, ok, toolsetHash } from '../e1/tools/core.mjs';
import { TOOLS, TOOLSET, TOOLSET_HASH, TOOL_SOURCES } from '../e1/tools/index.mjs';
import { WAIT_TOOLS, newRecords } from '../e1/tools/wait.mjs';
import { fromStoreTime, possibleNows } from '../e1/world.mjs';

// Every expectation is counted from the world's own records, never through the backend or the tools, and no number
// here depends on a draw, so a world bump (ticket 06) changes what is counted, not whether the test holds.
const HOUR = 3600, DAY = 86400;
const rows = loadDaily();
const START = Date.parse('2026-11-18T10:00:00+05:30') / 1000;

// A case of `kind` at its frozen "now", or a baseline world (kind null) at the "now" `pickNow(world)` chooses.
function open(kind, pickNow) {
  const world = buildCase({ seed: `wait-${kind}`, cause: kind && { kind, starts_at: START }, rows });
  const now = kind ? freezeNow(world, START) : pickNow(world);
  const clock = openCaseClock({ world, now });
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-wait-')), 'r_w.sim.jsonl'), clock: clock.now });
  const call = (name, args) => TOOLSET.call(name, args, { backend: sim.backend, clock });
  return { world, now, clock, sim, call };
}

// The records each kind counts, by their creation time, straight from the world.
function createdTimes(world) {
  const { version, injection } = world;
  const store = t => fromStoreTime(t, version.utc_offset_s);
  return {
    payments: world.orders.map(o => o.payment.created_at),
    refunds: world.orders.flatMap(o => o.payment.refunds ?? []).map(r => r.created_at),
    orders: world.orders.map(o => o.created_at),
    // The store's code deploys, then one deploy per plugin update: the version's own and a case's injected one.
    deploys: [...version.store.deploys.map(d => store(d.at)), ...version.store.plugins.flatMap(p => p.updates.map(u => u.at)),
      ...[injection?.cause, injection?.decoy].filter(i => i?.plugin_version !== undefined).map(i => i.starts_at)],
    plugin_issues: version.plugin_issues.issues.map(i => store(i.opened)),
    messages: world.messages.map(m => m.created_at),
  };
}
const between = (times, before, after) => Object.fromEntries(Object.entries(times)
  .map(([kind, list]) => [kind, list.filter(at => at > before && at <= after).length]));

test('the case clock starts at a possible "now", ends 7 days later, and never moves past that', () => {
  const world = buildCase({ seed: 'wait-clock', rows });
  const [first] = possibleNows(world);
  assert.throws(() => openCaseClock({ world, now: first + 1 }), /not a possible "now"/);
  assert.throws(() => openCaseClock({ world, now: first - HOUR }), /not a possible "now"/);
  const clock = openCaseClock({ world, now: first });
  assert.equal(clock.horizon, first + world.version.future_days * DAY);
  assert.ok(clock.horizon <= world.ends_at, 'the horizon is inside the world\'s days');
  assert.throws(() => clock.advance(clock.horizon - first + 1), /past the horizon/);
  assert.throws(() => clock.advance(0), /above 0/);
  assert.equal(clock.now(), first, 'a refused advance leaves the clock');
  assert.equal(clock.advance(clock.horizon - first), clock.horizon);
});

test('a wait that lands on the horizon passes; one more hour is refused and the clock does not move', async () => {
  const { world, now, clock, sim, call } = open('plugin_670');
  const total = (clock.horizon - now) / HOUR;
  assert.equal(total, 24 * world.version.future_days);
  // Up to 5 hours short of the horizon, then 6 hours (one too many), then the 5 that are left.
  let at = now;
  while ((clock.horizon - at) / HOUR > 5) {
    const hours = Math.min(24, (clock.horizon - at) / HOUR - 5);
    const { result } = await call('wait', { hours, reason: 'see what arrives' });
    assert.equal(result.now, at + hours * HOUR);
    at = result.now;
  }
  const refused = await call('wait', { hours: 6, reason: 'one hour too many' });
  assert.equal(refused.error.field, 'hours');
  assert.equal(refused.result, undefined);
  assert.match(refused.note, /so 5 h are left: call wait again with hours from 1 to 5\./);
  assert.equal(clock.now(), at, 'the clock does not move');
  assert.equal(await sim.backend.now(), at, 'nor does what the backend answers');

  const landed = await call('wait', { hours: 5, reason: 'to the end' });
  assert.equal(landed.result.now, clock.horizon);
  const past = await call('wait', { hours: 1, reason: 'past the end' });
  assert.equal(past.error.field, 'hours');
  assert.match(past.note, /is the end of the case clock, so no wait is left/);
  assert.equal(clock.now(), clock.horizon);
  sim.close();
});

// Waits 24 h at a time to the horizon; each wait's counts must be the world's records between its two clocks.
async function waitToHorizon({ world, now, clock, sim, call }) {
  const times = createdTimes(world);
  const seen = Object.fromEntries(Object.keys(times).map(kind => [kind, 0]));
  for (let before = now; before < clock.horizon;) {
    const { result, note } = await call('wait', { hours: 24, reason: 'a day later' });
    assert.deepEqual(result.new_records, between(times, before, result.now), `from ${before} to ${result.now}`);
    assert.match(note, /^Waited 24 h: now is .+ IST, was .+ IST\./);
    for (const [kind, n] of Object.entries(result.new_records)) seen[kind] += n;
    before = result.now;
  }
  sim.close();
  assert.deepEqual(seen, between(times, now, clock.horizon));
  return seen;
}

test('wait counts the world\'s records created between the clock before and the clock after, kind by kind', async () => {
  // A late authorization's payments are auto-refunded once the capture window ends, inside the 7 days.
  const late = await waitToHorizon(open('late_authorization'));
  assert.ok(late.payments > 0 && late.orders > 0 && late.messages > 0 && late.refunds > 0, JSON.stringify(late));
  // The deploy log and the issue search take no window, so wait cuts their rows itself: a baseline world at the first
  // "now" whose 7 days hold both a deploy and a newly opened issue, found from the world, covers that cut.
  const holdsBoth = world => now => ['deploys', 'plugin_issues']
    .every(kind => between(createdTimes(world), now, now + world.version.future_days * DAY)[kind] > 0);
  const store = await waitToHorizon(open(null, world => possibleNows(world).find(holdsBoth(world))));
  assert.ok(store.deploys > 0 && store.plugin_issues > 0, JSON.stringify(store));
});

test('a record at the clock before is not new, and one at the clock after is', async () => {
  // Hourly clocks seldom meet a record's second, so the edges are tested on windows cut at records' own times.
  const setup = open('late_authorization');
  const { world, now, clock, sim, call } = setup;
  while (clock.now() < clock.horizon) await call('wait', { hours: 24, reason: 'to the end' });
  const times = createdTimes(world);
  for (const [kind, list] of Object.entries(times)) {
    for (const t of list.filter(at => at > now + 1 && at < clock.horizon).slice(0, 3)) {
      for (const [before, after] of [[t - 1, t], [t, clock.horizon], [now, t - 1]]) {
        assert.deepEqual(await newRecords(sim.backend, before, after), between(times, before, after), `${kind} at ${t}: (${before}, ${after}]`);
      }
    }
  }
  sim.close();
});

test('a record wait counts can be read at the new now, and the one before cannot see it', async () => {
  const { world, now, sim, call } = open('plugin_670');
  const next = world.orders.map(o => o.payment).filter(p => p.created_at > now).sort((a, b) => a.created_at - b.created_at)[0];
  assert.equal((await call('fetch_payment', { payment_id: next.id })).error.field, 'payment_id');
  const hours = Math.ceil((next.created_at - now) / HOUR);
  const { result } = await call('wait', { hours, reason: 'the next payment' });
  assert.ok(result.new_records.payments >= 1);
  assert.equal((await call('fetch_payment', { payment_id: next.id })).result.id, next.id);
  sim.close();
});

test('wait needs the run\'s clock, and the backend must read that clock', async () => {
  const { world, now, sim } = open('plugin_670');
  await assert.rejects(TOOLSET.call('wait', { hours: 1, reason: 'no clock' }, { backend: sim.backend }), /must pass its case clock/);
  const other = { now: () => now + HOUR };
  await assert.rejects(TOOLSET.call('fetch_payment', { payment_id: world.orders[0].payment.id }, { backend: sim.backend, clock: other }),
    /does not read the run's case clock/);
  sim.close();
});

test('the clocks must still agree after a handler, so a result is never scanned as of a time the run did not reach', async () => {
  const { world, now, sim: unused } = open('plugin_670');
  unused.close();
  let backendNow = now;
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-wait-')), 'r_s.sim.jsonl'), clock: () => backendNow });
  const stray = defineTool({ name: 'stray', description: 'Moves the backend\'s clock only.', schema: { type: 'object', properties: {},
    required: [], additionalProperties: false }, handler: async () => { backendNow += HOUR; return ok({}, note('wait_end', { now: 'x' })); } });
  await assert.rejects(createToolset([stray]).call('stray', {}, { backend: sim.backend, clock: { now: () => now } }),
    /does not read the run's case clock/);
  sim.close();
});

test('wait validates hours 1-24 and needs a reason', async () => {
  const { now, clock, sim, call } = open('plugin_670');
  for (const hours of [0, 25]) assert.equal((await call('wait', { hours, reason: 'x' })).error.field, 'hours');
  assert.equal((await call('wait', { hours: 1.5, reason: 'x' })).error.field, 'hours');
  assert.equal((await call('wait', { hours: 1 })).error.field, 'reason');
  assert.equal(clock.now(), now);
  sim.close();
});

const NAMES = ['fetch_all_payments', 'fetch_payment', 'fetch_order_payments', 'fetch_all_refunds', 'webhook_deliveries',
  'capture_settings', 'wc_list_orders', 'wc_get_order', 'wc_system_status', 'ga4_run_report', 'list_deploys',
  'search_plugin_issues', 'list_messages', 'store_revenue', 'payment_outcomes', 'compare_records', 'late_authorizations',
  'webhook_delivery_stats', 'wait'];

test('the toolset lists every tool built so far, 19 until ticket 11 adds price_orders and propose', () => {
  assert.deepEqual([...TOOLSET.definitions.map(t => t.name)].sort(), [...NAMES].sort());
  assert.equal(TOOLS.length, 19);
  // The hashed modules are every module in the folder: a new one cannot be left out of the hash.
  const folder = readdirSync(join(import.meta.dirname, '..', 'e1', 'tools')).filter(file => file.endsWith('.mjs'));
  assert.deepEqual(Object.keys(TOOL_SOURCES).sort(), folder.map(file => `e1/tools/${file}`).sort());
});

test('the toolset hash changes when any one description, schema, note template, cap or module changes', () => {
  const base = { tools: TOOLS, sources: TOOL_SOURCES };
  assert.equal(toolsetHash(base), TOOLSET_HASH);
  assert.match(TOOLSET_HASH, /^[0-9a-f]{64}$/);
  const swap = (i, change) => TOOLS.map((tool, j) => (j === i ? { ...tool, ...change(tool) } : tool));
  const changed = {
    description: { ...base, tools: swap(3, t => ({ description: `${t.description} ` })) },
    schema: { ...base, tools: swap(0, t => ({ schema: { ...t.schema, properties: { ...t.schema.properties, from: { ...t.schema.properties.from, minimum: 0 } } } })) },
    name: { ...base, tools: swap(TOOLS.length - 1, () => ({ name: 'sleep' })) },
    order: { ...base, tools: [...TOOLS].reverse() },
    note: { ...base, notes: { ...NOTES, wait_end: NOTES.wait_end.replace('no wait', 'nothing') } },
    cap: { ...base, caps: { ...CAPS, page_rows: CAPS.page_rows + 1 } },
    module: { ...base, sources: { ...TOOL_SOURCES, 'e1/tools/woocommerce.mjs': `${TOOL_SOURCES['e1/tools/woocommerce.mjs']}\n` } },
  };
  for (const [what, input] of Object.entries(changed)) assert.notEqual(toolsetHash(input), TOOLSET_HASH, what);
  // Only line endings differ between a Windows checkout and CI.
  const crlf = Object.fromEntries(Object.entries(TOOL_SOURCES).map(([path, text]) => [path, text.replace(/\n/g, '\r\n')]));
  assert.equal(toolsetHash({ ...base, sources: crlf }), TOOLSET_HASH);
  // A toolset built only from wait has its own hash.
  assert.notEqual(toolsetHash({ ...base, tools: WAIT_TOOLS }), TOOLSET_HASH);
});

test('the toolset hash is the same in a fresh process', () => {
  const index = pathToFileURL(join(import.meta.dirname, '..', 'e1', 'tools', 'index.mjs')).href;
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { TOOLSET_HASH } from ${JSON.stringify(index)}; process.stdout.write(TOOLSET_HASH);`], { encoding: 'utf8' });
  assert.equal(fresh, TOOLSET_HASH);
});
