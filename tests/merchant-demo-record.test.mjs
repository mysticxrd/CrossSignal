// Tickets 10 and 13: the recorder of the merchant demo's investigations, with nothing sent. The live path is answered by
// stubs in the provider's shape, on a ledger, a lock and a folder of the test's own.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checklist } from '../e1/checklist.mjs';
import { codeCard, codeProvider } from '../e1/code-provider.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { createRunLog } from '../e1/run-log.mjs';
import { CAP_MICROS, RUNS, STORES, checkRun, demoStore, draftIncident } from '../merchant-demo/recording.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { LIVE_CARD } from '../scripts/e1-batch.mjs';
import { CappedBudget, record } from '../scripts/merchant-demo-record.mjs';

const card = loadPriceCard(LIVE_CARD), KEY = 'test-key-not-real-0123456789', roots = [];
after(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));
const folder = () => { const root = mkdtempSync(join(tmpdir(), 'merchant-record-')); roots.push(root); return root; };

// The checklist in the model's place: it proposes the right fix, with no claims, which prompt v4's propose needs.
async function* fix(trigger) {
  const run = checklist(trigger);
  for (let step = await run.next(); !step.done; ) step = await run.next(yield step.value.map(([tool, args]) => [tool, tool === 'propose' ? { ...args, claims: [] } : args]));
}
function live(root = folder(), over = {}) {
  const sent = { catalog: 0, chat: 0 };
  const catalog = { data: [{ id: card.model, context_length: card.contextTokens, pricing: { prompt: '0.0000003', completion: '0.0000012', input_cache_read: '0.000000006' } }] };
  return { root, sent, options: { live: true, dir: root, lockPath: join(root, 'lock.sqlite'), ledgerPath: join(root, 'ledger.sqlite'), ceilingMicros: 25_000_000,
    env: { NEBIUS_API_KEY: KEY }, envFile: join(root, 'no.env'), log: () => {},
    fetchImpl: async url => { assert.match(String(url), /\/models\?verbose=true$/); sent.catalog += 1; return new Response(JSON.stringify(catalog)); },
    fetchFor: () => { const { fetchImpl } = codeProvider(card, fix); return async (...args) => { sent.chat += 1; return fetchImpl(...args); }; }, ...over } };
}
const claimed = root => { const db = new OrderBudget(join(root, 'ledger.sqlite'), 0); try { return db.db.prepare('SELECT id FROM runs').all().length; } finally { db.close(); } };

test('the agreed limits are three runs and two dollars', () => assert.deepEqual([RUNS, CAP_MICROS], [3, 2_000_000]));

test('a rehearsal spends nothing and shows the first run that passes, with why the others were not', { timeout: 120_000 }, async () => {
  const { runs, chosen, report, folder: made } = await record({ dir: folder(), log: () => {}, env: {}, fetchImpl: () => assert.fail('a rehearsal sent something') });
  assert.deepEqual(runs.map(r => r.passes), [false, true, true]);
  assert.equal(chosen.repeat, 2);
  assert.deepEqual(runs[0].attempts[0].checks.map(c => c.ok), [false, true, true, true, false]);
  assert.equal(chosen.misfit, null);
  // The right fix, but no order cited: reported for the owner, and no reason to pass the run over.
  assert.match(runs[2].misfit, /order 10836 has no evidence/);
  assert.match(report, /^# Rehearsal: code played the AI, and no model ran/);
  assert.match(report, /Run 1: not shown: it failed a check[\s\S]*Run 2: shown[\s\S]*Run 3: not shown: run 2 passed first/);
  assert.equal(readFileSync(join(made, 'report.md'), 'utf8'), report);

  const store = demoStore(), draft = draftIncident(chosen.attempts[0].path, { store, card: codeCard('rehearsal') }), read = readIncident(draft);
  assert.deepEqual([read.alert.gap_paise, read.proposal.recoverable_paise], [11524128, 2724747]);
  assert.deepEqual(read.proposal.actions, ['repair_connection', 'mark_orders_paid']);

  // A log changed after the run no longer replays, whatever else it says.
  const path = chosen.attempts[0].path, forged = join(folder(), 'forged.jsonl');
  const events = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const strip = event => Object.fromEntries(Object.entries(event).filter(([name]) => !['seq', 'prev', 'type'].includes(name)));
  const log = createRunLog(forged, strip(events[0]));
  for (const e of events.slice(1, -1)) log.append(e.type, e.type === 'priced_proposal' ? { ...strip(e), recoverable_orders: e.recoverable_orders.slice(1) } : strip(e));
  log.close(events.at(-1).status, strip(events.at(-1)));
  const checks = await checkRun(forged, { store, card: codeCard('rehearsal'), system: PROMPTS.v4 });
  assert.deepEqual(checks.map(c => c.ok), [true, false, true, false, true]);
  assert.match(checks[3].detail, /10836/);
});

test('a rehearsal of the second store passes over a run that proposes a fix, and shows the first that changes nothing', { timeout: 120_000 }, async () => {
  const { runs, chosen, report } = await record({ which: 'second', dir: folder(), log: () => {}, env: {}, fetchImpl: () => assert.fail('a rehearsal sent something') });
  assert.deepEqual(runs.map(r => r.attempts[0].checks.map(c => c.ok)), [[false, true, true, true], [true, true, true, true], [true, true, true, true]]);
  assert.equal(chosen.repeat, 2);
  // The fix it proposed is reported, not hidden.
  assert.match(report, /Run 1: not shown: it failed a check[\s\S]*Fix: update_plugin[\s\S]*Run 2: shown/);
  const store = demoStore(STORES.second), read = readIncident(draftIncident(chosen.attempts[0].path, { store, card: codeCard('rehearsal') }));
  assert.deepEqual([read.id, read.proposal, read.branches, read.alert.gap_pct, read.gap.explained_paise], ['no-change', null, { monitor: null }, 34.21, 0]);
});

test('a run of the second store that asks the merchant about an order, or reports another problem, says so', { timeout: 120_000 }, async () => {
  const { root, options } = live(undefined, { which: 'second', fetchFor: () => codeProvider(card, asks).fetchImpl });
  async function* asks(trigger) {
    const run = fix(trigger);
    for (let step = await run.next(); !step.done; ) step = await run.next(yield step.value.map(([tool, args]) => [tool, tool === 'propose'
      ? { ...args, asks: [{ order_id: 10865, reason: 'Is this one wanted?' }], side_findings: [{ summary: 'Some payments failed.', evidence_ids: [] }] } : args]));
  }
  const { runs, chosen, report } = await record(options);
  assert.deepEqual([chosen, claimed(root)], [null, RUNS]);
  assert.deepEqual(runs[0].attempts[0].checks.map(c => c.ok), [true, true, true, false]);
  assert.match(report, /^# Recording the second incident[\s\S]*No run passed every check[\s\S]*Asks about order 10865: Is this one wanted\?[\s\S]*Another problem it reports: Some payments failed/);
});

test('live runs are three, never made again, and never replaced by new ones', { timeout: 120_000 }, async () => {
  const { root, sent, options } = live(), first = await record(options);
  assert.equal(claimed(root), RUNS);
  assert.equal(first.chosen.repeat, 1);
  assert.deepEqual(first.mismatches, []);
  assert.match(first.report, /charged, under a limit of \$2\.0000/);
  assert.ok(!first.report.includes(KEY));
  const { chat } = sent;
  assert.equal((await record(options)).report, first.report);
  assert.deepEqual([sent.chat, claimed(root)], [chat, RUNS]);

  // Nothing is left to pay for, so the report needs no key and asks the provider nothing.
  const offline = { ...options, env: {}, fetchImpl: () => assert.fail('asked the provider') };
  assert.equal((await record(offline)).report, first.report);

  // One log is gone: that run is not taken for one that never began.
  const lost = first.runs[0].attempts[0], text = readFileSync(lost.path);
  rmSync(lost.path);
  await assert.rejects(record(options), new RegExp(`the log of ${lost.id} is missing`));
  writeFileSync(lost.path, text);
  assert.deepEqual([sent.chat, claimed(root)], [chat, RUNS]);

  // All of them are gone, but the ledger still holds the three runs.
  rmSync(first.folder, { recursive: true, force: true });
  await assert.rejects(record(options), /3 runs were already made and their logs are not in/);
  // Runs made before the prompt or the code changed carry other ids.
  const other = live();
  const ledger = new OrderBudget(other.options.ledgerPath, 0);
  ledger.claim('merchant-demo-1-r1-000000000000', 'nebius');
  ledger.close();
  await assert.rejects(record(other.options), /already made under another version \(merchant-demo-1-r1-000000000000\)/);
  assert.deepEqual([sent.chat, other.sent.chat], [chat, 0]);
});

test('the limit holds inside a run, over every run together', { timeout: 120_000 }, async () => {
  const budget = new CappedBudget(':memory:', 25_000_000, { ids: ['a', 'b'], capMicros: 100 });
  for (const id of ['a', 'b']) budget.claim(id, 'nebius');
  budget.reserve('a', 11, 60);
  assert.throws(() => budget.reserve('b', 11, 41), /spend_ceiling_reached/);
  budget.settle('a', 11, 50);
  budget.reserve('b', 11, 50);
  assert.throws(() => budget.reserve('a', 21, 1), /spend_ceiling_reached/);
  budget.close();

  // Too little for a run to start: nothing is sent, and the report says so.
  const { sent, options } = live(undefined, { capMicros: 499_999 }), { chosen, report } = await record(options);
  assert.deepEqual([sent.chat, chosen], [0, null]);
  assert.match(report, /Not finished[\s\S]*Run 1: a spending limit refused it/);
});

test('a live run that reaches the limit is stopped partway, and a run cut off says what it cost and why', { timeout: 120_000 }, async () => {
  // Between this run's requests, all but a sliver of the limit is taken, as costs that never came back would take it.
  const at = live(undefined, { capMicros: 500_000 });
  at.options.fetchFor = ({ runId }) => { const { fetchImpl } = codeProvider(card, fix); let held = false; return async (...args) => {
    if (!held) { held = true; const ledger = new OrderBudget(at.options.ledgerPath, 25_000_000); ledger.reserve(runId, 991, 480_000); ledger.close(); }
    at.sent.chat += 1;
    return fetchImpl(...args);
  }; };
  const stopped = await record(at.options);
  assert.equal(stopped.runs[0].attempts[0].status, 'spend_ceiling_reached');
  assert.deepEqual([at.sent.chat, stopped.chosen], [1, null]);
  assert.match(stopped.report, /Not finished[\s\S]*Run 1: a spending limit refused its restart[\s\S]*\$0\.4800 held, its cost never reported/);

  const down = live(undefined, { fetchFor: () => async () => new Response('the model is not here', { status: 400 }) });
  const { report, runs } = await record(down.options);
  assert.deepEqual(runs.map(r => r.attempts.length), [2, 2, 2]);
  assert.match(report, /No run passed every check[\s\S]*Run 1: not shown: both attempts were cut off[\s\S]*HTTP 400: .*the model is not here/);
});

test('a live start needs a key, and a changed price stops it before any run', async () => {
  const none = live(undefined, { env: {} });
  await assert.rejects(record(none.options), /provider_key_unavailable/);
  const dear = live(undefined, { fetchImpl: async () => new Response(JSON.stringify({ data: [{ id: card.model, context_length: card.contextTokens, pricing: { prompt: '1', completion: '1' } }] })) });
  await assert.rejects(record(dear.options), /nebius_catalog_or_price_changed/);
  assert.deepEqual([claimed(dear.root), dear.sent.chat], [0, 0]);
});
