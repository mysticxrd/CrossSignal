// Ticket 33b: `npm run e1:batch -- --live` runs a model batch on the shared ledger under a batch cap. Nothing leaves
// the process: the catalog and every send are answered by stubs, the sends in DeepSeek's shape with the checklist's
// turns (e1/code-provider.mjs given the DeepSeek card), so the ledger is charged at the real price card.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { batchRunId, harnessVersion } from '../e1/batch.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { codeProvider } from '../e1/code-provider.mjs';
import { OUTPUT_LIMITS } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { AGENT_PROMPT, PROMPTS } from '../e1/prompt.mjs';
import { decisionCard } from '../e1/discovery-card.mjs';
import { RENDER_VERSION, UNCERTAIN } from '../e1/render.mjs';
import { ledgerAttempt } from '../e1/provider.mjs';
import { batchResults } from '../e1/results.mjs';
import { batchOps, probeStops } from '../e1/batch-ops.mjs';
import { restartId } from '../e1/run.mjs';
import { STATUSES, ZERO, closeNotRun, createRunLog, sha256, verifyChain } from '../e1/run-log.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { LIVE_CARD, batchCommand } from '../scripts/e1-batch.mjs';
import { LIVE_CARDS, checkLog } from '../scripts/e1-replay.mjs';
import { gradedLogs } from '../scripts/e1-watch-table.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';
import { methods } from '../scripts/verify-e1.mjs';

const card = loadPriceCard(LIVE_CARD);
const KEY = 'test-key-not-real-0123456789';
const keys = new Map(JSON.parse(readFileSync(keysPath, 'utf8')).cases.map(c => [c.id, c.key]));
const CEILING = 25_000_000;

function place(t) {
  const root = mkdtempSync(join(tmpdir(), 'e1-batch-live-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, dir: join(root, 'runlogs'), lockPath: join(root, 'lock.sqlite'), ledgerPath: join(root, 'ledger.sqlite') };
}

// The catalog as Nebius lists the card's model, per-token prices as strings; `price` overrides the prompt price.
const catalog = (price = '0.0000003', id = card.model) => ({ data: [{ id, context_length: card.contextTokens,
  pricing: { prompt: price, completion: '0.0000012', input_cache_read: '0.000000006' } }] });

// Options for batchCommand: the catalog stub, and per run the checklist's turns in DeepSeek's shape. `sent` counts
// every request, catalog or send.
function stubs(at, { price, chat, served = card } = {}) {
  const sent = { catalog: 0, chat: 0 };
  const fetchImpl = async url => {
    assert.ok(String(url).endsWith('/models?verbose=true'), `only the catalog goes through fetchImpl, not ${url}`);
    sent.catalog += 1;
    return new Response(JSON.stringify(catalog(price, served.model)), { status: 200 });
  };
  const fetchFor = ({ caseId }) => {
    const provider = chat ?? codeProvider(served, methods(keys.get(caseId)).checklist).fetchImpl;
    return async (...args) => { sent.chat += 1; return provider(...args); };
  };
  return { sent, options: { dir: at.dir, lockPath: at.lockPath, ledgerPath: at.ledgerPath, ceilingMicros: CEILING, log: () => {},
    env: { NEBIUS_API_KEY: KEY }, envFile: join(at.root, 'no.env'), fetchImpl, fetchFor } };
}

// The checklist's turns propose without claims, as prompt version 3's toolset takes them (ticket 45C2).
const live = (batch, cases, cap, ...more) => ['--live', '--batch', batch, '--prompt', 'v3', '--cases', cases, '--repeats', '1', '--max-usd', cap, ...more];
const runIdOf = (batch, caseId) => batchRunId({ batch, caseId, repeat: 1, harness: harnessVersion({ system: PROMPTS.v3 }) });
const rowsOf = path => {
  const db = new DatabaseSync(path);
  try {
    return { runs: db.prepare('SELECT id, provider FROM runs ORDER BY id').all().map(r => ({ ...r })),
      sends: db.prepare('SELECT run, attempt, reserved, accounted FROM sends ORDER BY run, attempt').all().map(r => ({ ...r })) };
  } finally { db.close(); }
};
const logsIn = folder => readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl'))
  .map(f => verifyChain(readFileSync(join(folder, f), 'utf8')).events);

test('a live batch reserves and settles every send in the shared ledger, row for row with its run logs', { timeout: 120_000 }, async t => {
  const at = place(t), { sent, options } = stubs(at), printed = [];
  const runs = await batchCommand(live('L1', 'dev-01', '6'), { ...options, log: line => printed.push(line) });
  assert.deepEqual(runs.map(r => r.ran), [true]);
  assert.equal(sent.catalog, 1);
  assert.ok(sent.chat > 0);
  const events = logsIn(join(at.dir, 'L1')), header = events[0][0];
  assert.equal(header.harness_version, harnessVersion({ system: PROMPTS.v3 }), 'the run starts from the agent\'s prompt');
  assert.equal(JSON.parse(readFileSync(join(at.dir, 'L1', 'batch.json'), 'utf8')).card.model, card.model, 'the batch is pinned to the DeepSeek card');
  const { runs: claimed, sends } = rowsOf(at.ledgerPath);
  assert.deepEqual(claimed, [{ id: runIdOf('L1', 'dev-01'), provider: 'nebius' }]);
  const lines = events.flatMap(log => {
    const sendOf = new Map(log.filter(e => e.type === 'send_intent').map(e => [e.seq, e.send]));
    return log.filter(e => e.type === 'send_attempt').map(e => ({ run: log[0].run_id, attempt: ledgerAttempt(sendOf.get(e.intent), e.attempt),
      reserved: e.reserved_micros, accounted: e.settled_micros ?? null }));
  });
  assert.equal(lines.length, sent.chat);
  assert.deepEqual(sends, lines.sort((a, b) => a.attempt - b.attempt));
  assert.ok(sends.every(r => r.reserved > 0 && r.accounted > 0), 'priced at the real card, not at zero');
  assert.ok(readFileSync(join(at.dir, 'L1', `${runIdOf('L1', 'dev-01')}.jsonl`), 'utf8').indexOf(KEY) === -1, 'the key is never logged');
  const settled = sends.reduce((sum, r) => sum + r.accounted, 0);
  assert.ok(printed.some(l => l.startsWith(runIdOf('L1', 'dev-01')) && l.endsWith(`$${(settled / 1e6).toFixed(6)} settled`)), 'the run prints its settled cost');
  assert.ok(printed.some(l => l.startsWith(`replay ${runIdOf('L1', 'dev-01')}.jsonl: reproduced `)), 'the closing check replays the log');
  assert.ok(printed.includes(`reconciled ${lines.length} send attempts in 1 logs with ${sends.length} ledger rows: 0 mismatched, 0 held, 0 corrected`));
  const after = await batchCommand(live('L1', 'dev-01', '6', '--estimate'), { ...options, env: {} });
  assert.deepEqual([after.closed, after.to_run, after.most_this_start_micros], [1, 0, 0], 'a closed run is not counted again');
  const moved = await batchCommand(live('L1', 'dev-01,dev-02', '6', '--estimate'), { ...options, env: {} });
  assert.match(moved.refused, /^batch_pin_changed/, '--estimate says a start with another case list would be refused');
});

test('a stub-DeepSeek batch\'s logs replay reproduced, byte for byte, with nothing sent', { timeout: 120_000 }, async t => {
  const at = place(t), { sent, options } = stubs(at);
  await batchCommand(live('L4', 'dev-01,dev-07', '6'), options);
  const folder = join(at.dir, 'L4'), before = { ...sent }, files = readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl'));
  assert.equal(files.length, 2);
  for (const file of files) {
    const bytes = readFileSync(join(folder, file));
    const result = await checkLog(join(folder, file));
    assert.equal(result.status, 'reproduced', file);
    assert.equal(result.head, verifyChain(bytes.toString('utf8')).head, 'the replay rebuilt the same chain');
    assert.ok(readFileSync(join(folder, file)).equals(bytes), 'the log is untouched');
  }
  assert.deepEqual(sent, before, 'a replay sends nothing, not even the catalog check');
});

// The effort and model comparison: both sit in the batch's pin, outside the harness version, and a replay reads them there.
test('a batch at high effort on the newer model sends, pins and replays both', { timeout: 120_000 }, async t => {
  const newer = loadPriceCard('deepseek-v4.1-flash-1214'), bodies = [];
  const code = codeProvider(newer, methods(keys.get('dev-01')).checklist).fetchImpl;
  const at = place(t), { options } = stubs(at, { served: newer, chat: async (url, init) => { bodies.push(JSON.parse(init.body)); return code(url, init); } });
  const start = live('H1', 'dev-01', '6', '--model', newer.id, '--effort', 'high'), folder = join(at.dir, 'H1'), pinned = join(folder, 'batch.json');
  await batchCommand(start, options);
  assert.ok(bodies.length > 0);
  assert.ok(bodies.every(b => b.reasoning_effort === 'high' && b.model === newer.model), 'every agent send asks for high on the newer model');
  const pin = JSON.parse(readFileSync(pinned, 'utf8'));
  assert.deepEqual([pin.effort, pin.card.id, pin.harness_version], ['high', newer.id, harnessVersion({ system: PROMPTS.v3 })]);
  const path = join(folder, `${runIdOf('H1', 'dev-01')}.jsonl`);
  assert.equal((await checkLog(path)).status, 'reproduced');

  const estimated = async (...more) => (await batchCommand(live('H1', 'dev-01', '6', '--estimate', ...more), { ...options, env: {} })).refused;
  assert.equal(await estimated('--model', newer.id, '--effort', 'high'), undefined);
  assert.match(await estimated('--model', newer.id), /^batch_pin_changed/, 'low cannot join a high batch');
  assert.match(await estimated('--effort', 'high'), /^batch_pin_changed/, 'nor the other model');
  writeFileSync(pinned, JSON.stringify({ ...pin, effort: 'low' }));
  await assert.rejects(checkLog(path), /replay_mismatch.*request_/, 'a replay at another effort does not match the log');

  const ops = batchOps(folder), text = JSON.stringify(ops);
  assert.deepEqual(ops.runs, { planned: 1, closed: 1, not_scored: 0, unfinished: 0, not_started: 0 });
  assert.equal(ops.sends.answered, bodies.length);
  assert.ok(ops.spend_micros.settled > 0);
  assert.deepEqual([ops.sends.unpriced, ops.sends.http_failures], [0, {}]);
  assert.ok(![...STATUSES].some(s => s !== 'crashed' && text.includes(s)) && !text.includes('dev-01'), 'no run status and no case is named');
});

// The wide output limit is a loop setting, so it moves the harness version; the pin names it and a replay reads it there.
test('a batch under the wide output limit sends, pins and replays it, and its ops count a send that timed out', { timeout: 120_000 }, async t => {
  const bodies = [], code = codeProvider(card, methods(keys.get('dev-01')).checklist).fetchImpl, wide = ['--output-limit', '32768'];
  const at = place(t), printed = [], { options } = stubs(at, { chat: async (url, init) => { bodies.push(JSON.parse(init.body)); return code(url, init); } });
  const folder = join(at.dir, 'W1'), pinned = join(folder, 'batch.json');
  const [run] = await batchCommand(live('W1', 'dev-01', '6', ...wide), { ...options, log: line => printed.push(line) });
  const agent = bodies.filter(b => b.tools);
  assert.ok(agent.length > 0 && agent.every(b => b.max_completion_tokens === 32768));
  assert.ok(printed.some(l => l.includes('output limit 32768')));
  const pin = JSON.parse(readFileSync(pinned, 'utf8')), path = join(folder, `${run.run_id}.jsonl`);
  assert.deepEqual([pin.output_limit, pin.harness_version], [32768, harnessVersion({ system: PROMPTS.v3, caps: OUTPUT_LIMITS[32768] })]);
  assert.equal((await checkLog(path)).status, 'reproduced');

  const estimated = async (...more) => (await batchCommand(live('W1', 'dev-01', '6', '--estimate', ...more), { ...options, env: {} })).refused;
  assert.equal(await estimated(...wide), undefined);
  assert.match(await estimated(), /^batch_pin_changed.* output limit/, 'the default limit cannot join it');
  for (const output_limit of [8192, undefined]) {
    writeFileSync(pinned, JSON.stringify({ ...pin, output_limit }));
    assert.equal((await checkLog(path)).status, 'harness_changed', 'a replay under another limit never reads as reproduced');
  }
  writeFileSync(pinned, JSON.stringify({ ...pin, output_limit: 9000 }));
  await assert.rejects(checkLog(path), /unreproducible: .* unknown output limit, 9000/);
  writeFileSync(pinned, JSON.stringify(pin));

  assert.deepEqual([batchOps(folder).output_limit, batchOps(folder).sends.timed_out], [32768, 0]);
  const restart = join(folder, `${restartId(run.run_id)}.jsonl`), counted = (purpose, attempts) => {
    rmSync(restart, { force: true });
    const log = createRunLog(restart, { run_id: restartId(run.run_id) }), { seq } = log.append('send_intent', { send: 1, ...purpose });
    for (let attempt = 1; attempt <= attempts; attempt += 1) log.append('send_attempt', { intent: seq, attempt, http_status: null, reserved_micros: 1, settled_micros: null });
    closeNotRun(log, 'provider_unavailable', { error: 'request_timeout' });
    const { timed_out, timed_out_after_retry } = batchOps(folder).sends;
    return [timed_out, timed_out_after_retry];
  };
  assert.deepEqual(counted({}, 1), [1, 0]);
  assert.deepEqual(counted({}, 2), [1, 1], 'a timeout after a retry still counts, and is named');
  assert.deepEqual(counted({ purpose: 'shorten_summary' }, 1), [0, 0], 'the shortener is not the agent');
});

test('the operational summary counts a torn restart as not scored and a send killed mid-request as unpriced', { timeout: 120_000 }, async t => {
  const at = place(t), { options } = stubs(at), id = runIdOf('H3', 'dev-01'), folder = join(at.dir, 'H3'), path = join(folder, `${id}.jsonl`);
  await batchCommand(live('H3', 'dev-01', '6'), options);
  const lines = readFileSync(path, 'utf8').split('\n'), sent = lines.findIndex(l => l && JSON.parse(l).type === 'send_intent');
  writeFileSync(path, `${lines.slice(0, sent + 1).join('\n')}\n`);
  assert.deepEqual([batchOps(folder).runs.unfinished, batchOps(folder).sends.unpriced], [1, 1]);
  assert.equal(probeStops(batchOps(folder)).incomplete, true);
  writeFileSync(join(folder, `${restartId(id)}.jsonl`), '{"seq":0,"type":"hea');
  assert.deepEqual(batchOps(folder).runs, { planned: 1, closed: 0, not_scored: 1, unfinished: 0, not_started: 0 });
});

test('--model, --effort and --output-limit take only the known names, and only with --live', async t => {
  const { sent, options } = stubs(place(t));
  await assert.rejects(batchCommand(live('H2', 'dev-01', '6', '--effort', 'medium'), options), /--effort is low or high, not medium/);
  await assert.rejects(batchCommand(live('H2', 'dev-01', '6', '--model', 'gpt'), options), new RegExp(`--model is ${LIVE_CARDS.join(' or ')}, not gpt`));
  await assert.rejects(batchCommand(live('H2', 'dev-01', '6', '--output-limit', '16384'), options), /--output-limit is 8192 or 32768, not 16384/);
  for (const flag of [['--effort', 'high'], ['--output-limit', '32768']]) await assert.rejects(batchCommand(['--batch', 'H2', ...flag], options), /go with --live/);
  assert.deepEqual(sent, { catalog: 0, chat: 0 });
});

test('the probe stops on a refusal, on two replies cut off or timed out, on two runs not scored and on a projection past the cap', () => {
  const ops = { spend_micros: { per_started_run: 93_750 }, cut_off: { at_limit: 1 }, sends: { answered: 40, unpriced: 0, timed_out: 0, http_failures: { 529: 3 } },
    runs: { not_scored: 1, unfinished: 0, not_started: 0 } };
  const stopped = more => Object.entries(probeStops({ ...ops, ...more })).filter(([, v]) => v === true).map(([k]) => k);
  assert.deepEqual(stopped({}), [], 'exactly at each limit still goes on');
  assert.deepEqual(stopped({ spend_micros: { per_started_run: 93_751 } }), ['over_cap']);
  assert.deepEqual(stopped({ cut_off: { at_limit: 2 } }), ['cut_off']);
  assert.deepEqual(stopped({ sends: { ...ops.sends, timed_out: 1 } }), ['cut_off'], 'one cut off and one timed out make two');
  assert.deepEqual(stopped({ sends: { answered: 1, unpriced: 0, timed_out: 0, http_failures: { 400: 1 } } }), ['refused']);
  assert.deepEqual(stopped({ runs: { not_scored: 2, unfinished: 0, not_started: 0 } }), ['not_scored']);
  assert.deepEqual(stopped({ runs: { not_scored: 0, unfinished: 0, not_started: 1 } }), ['incomplete']);
});

test('a ledger row changed after the batch fails the closing check, naming the row, and writes nothing', { timeout: 120_000 }, async t => {
  const at = place(t), { options } = stubs(at), id = runIdOf('L5', 'dev-01');
  await batchCommand(live('L5', 'dev-01', '6'), options);
  const folder = join(at.dir, 'L5'), files = () => readdirSync(folder, { recursive: true }).sort()
    .map(f => [f, statSync(join(folder, f)).isFile() ? readFileSync(join(folder, f), 'utf8') : 'folder']);
  const db = new DatabaseSync(at.ledgerPath);
  try { db.prepare('UPDATE sends SET accounted = accounted + 1 WHERE run = ? AND attempt = 21').run(id); } finally { db.close(); }
  const kept = files(), ledger = rowsOf(at.ledgerPath);
  await assert.rejects(batchCommand(live('L5', 'dev-01', '6'), options), error => {
    assert.match(error.message, /^closing_check_failed: 1 found$/);
    assert.match(error.detail, new RegExp(`^ledger ${id} ledger attempt 21 \\(send 2, attempt 1\\): ledger reserved \\d+, settled \\d+; log seq \\d+ reserved \\d+, settled \\d+$`));
    return true;
  });
  assert.deepEqual(files(), kept, 'the second start ran nothing and wrote nothing');
  assert.deepEqual(rowsOf(at.ledgerPath), ledger, 'nor did it touch the ledger');
});

test('a log that no longer replays, its chain still whole, fails the closing check', { timeout: 120_000 }, async t => {
  const at = place(t), { options } = stubs(at), id = runIdOf('L6', 'dev-01');
  await batchCommand(live('L6', 'dev-01', '6'), options);
  const path = join(at.dir, 'L6', `${id}.jsonl`), events = verifyChain(readFileSync(path, 'utf8')).events;
  events.find(e => e.type === 'send_intent').request_sha256 = ZERO;
  let prev = ZERO;
  writeFileSync(path, events.map((event, seq) => { const line = canonicalJson({ ...event, seq, prev }); prev = sha256(line); return `${line}\n`; }).join(''));
  await assert.rejects(batchCommand(live('L6', 'dev-01', '6'), options), error => {
    assert.match(error.detail, new RegExp(`^replay ${id}\\.jsonl: replay_mismatch: ${id} turn 1 seq 1 send_intent\\.request_sha256`));
    return true;
  });
});

// Codex on PR 126: the log sorts a reply's keys, so a live reply in another key order, or with a field the loop
// doesn't use, must not change the next request's bytes, or its replay fails at turn 2.
test('a reply whose calls come in another key order, with an extra field, still replays reproduced', { timeout: 120_000 }, async t => {
  const at = place(t), id = runIdOf('L7', 'dev-01'), code = codeProvider(card, methods(keys.get('dev-01')).checklist).fetchImpl;
  const chat = async (...args) => {
    const raw = await (await code(...args)).json(), message = raw.choices[0].message;
    message.tool_calls = message.tool_calls.map(({ id, type, function: { name, arguments: a } }, index) =>
      ({ type, index, id, function: { arguments: a, name } }));
    return new Response(JSON.stringify(raw), { status: 200 });
  };
  const { options } = stubs(at, { chat }), printed = [];
  await batchCommand(live('L7', 'dev-01', '6'), { ...options, log: line => printed.push(line) });
  const turns = verifyChain(readFileSync(join(at.dir, 'L7', `${id}.jsonl`), 'utf8')).events.filter(e => e.type === 'send_intent');
  assert.ok(turns.length > 1, 'the run went past turn 1');
  assert.ok(printed.some(l => l.startsWith(`replay ${id}.jsonl: reproduced `)), printed.join('\n'));
});

// Like the ceiling rule, the cap counts a run in flight twice, by what it already holds and by its $0.50, so it fails
// closed: the second run's first send reserves about $0.02 before the third asks, so $1.00 would admit one run, not two.
test('a cap of $1.10 admits two runs at once and leaves the third not admitted', { timeout: 120_000 }, async t => {
  const at = place(t), { options } = stubs(at);
  const runs = await batchCommand(live('L2', 'dev-01,dev-02,dev-03', '1.1'), options);
  assert.deepEqual(runs.map(r => r.status === 'not_admitted'), [false, false, true]);
  assert.deepEqual(rowsOf(at.ledgerPath).runs.map(r => r.id).sort(), [runIdOf('L2', 'dev-01'), runIdOf('L2', 'dev-02')].sort());
  assert.equal(existsSync(join(at.dir, 'L2', `${runIdOf('L2', 'dev-03')}.jsonl`)), false, 'a run not admitted writes no log');
});

test('a restart after a kill counts what the killed attempt still holds, reserved and unsettled', { timeout: 120_000 }, async t => {
  const at = place(t), { options } = stubs(at), first = runIdOf('L3', 'dev-01'), lines = [];
  // A kill after the first attempt's claim and reservation, before its log had a whole line: $0.70 still held.
  const budget = new OrderBudget(at.ledgerPath, CEILING);
  try { budget.claim(first, 'nebius'); budget.reserve(first, ledgerAttempt(1, 1), 700_000); } finally { budget.close(); }
  mkdirSync(join(at.dir, 'L3'), { recursive: true });
  writeFileSync(join(at.dir, 'L3', `${first}.jsonl`), '{"seq":1,"type":"hea');
  const refused = await batchCommand(live('L3', 'dev-01', '1.1'), options);
  assert.deepEqual(refused.map(r => [r.ran, r.status]), [[true, 'not_admitted']], '$0.70 held + $0.50 needed passes $1.10');
  assert.equal(rowsOf(at.ledgerPath).runs.length, 1, 'the restart was not claimed');
  const admitted = await batchCommand(live('L3', 'dev-01', '1.2'), { ...options, log: line => lines.push(line) });
  assert.equal(admitted[0].ran, true);
  assert.ok(lines.includes(`held ${first} ledger attempt 11 (send 1, attempt 1): 700000 reserved, held with no log line (killed before the attempt was logged)`),
    'the killed attempt\'s reservation is listed as held, not a mismatch');
  const restartSettled = rowsOf(at.ledgerPath).sends.filter(r => r.run === restartId(first)).reduce((sum, r) => sum + r.accounted, 0);
  assert.ok(restartSettled > 0);
  assert.ok(lines.some(l => l.startsWith(first) && l.endsWith(`$${(restartSettled / 1e6).toFixed(6)} settled, $0.700000 unsettled`)),
    'the run line counts the restart\'s settled cost and the first attempt\'s unsettled reservation');
  assert.ok(lines.includes(`no header ${first}: killed before its first line was whole; restarted from zeros`), 'the torn first log is reported');
  assert.match(lines.at(-1), /^batch cap \$1\.200000 this start/, 'the report reaches the ledger summary');
  assert.notEqual(admitted[0].status, 'not_admitted', '$0.70 + $0.50 fits $1.20');
  assert.deepEqual(rowsOf(at.ledgerPath).runs.map(r => r.id).sort(), [first, restartId(first)].sort());
});

test('a missing key refuses before anything is opened, claimed or sent', async t => {
  const at = place(t), { sent, options } = stubs(at);
  await assert.rejects(batchCommand(live('L4', 'dev-01', '6'), { ...options, env: {} }), /provider_key_unavailable/);
  assert.deepEqual(sent, { catalog: 0, chat: 0 });
  assert.equal(existsSync(at.ledgerPath), false);
  assert.equal(existsSync(at.dir), false);
});

test('an empty NEBIUS_API_KEY falls back to .env', async t => {
  const at = place(t), { sent, options } = stubs(at, { price: '0.0000004' }), envFile = join(at.root, '.env');
  writeFileSync(envFile, `NEBIUS_API_KEY=${KEY}\n`);
  // The catalog check comes after the key, so reaching it shows the key was read.
  await assert.rejects(batchCommand(live('L8', 'dev-01', '6'), { ...options, env: { NEBIUS_API_KEY: '' }, envFile }), /nebius_catalog_or_price_changed/);
  assert.equal(sent.catalog, 1);
});

test('a refused request is printed with the provider\'s error, runs once, and the key stays hidden', { timeout: 120_000 }, async t => {
  const at = place(t), lines = [];
  const chat = async () => new Response(JSON.stringify({ error: { message: `bad request for key ${KEY}` } }), { status: 400 });
  const { sent, options } = stubs(at, { chat });
  const runs = await batchCommand(live('L10', 'dev-01', '6'), { ...options, log: l => lines.push(l) });
  assert.deepEqual([runs.map(r => r.status), sent.chat], [['harness_error'], 1]);
  const [{ verdict }] = await gradedLogs(join(at.dir, 'L10'));
  assert.deepEqual([verdict.scored, verdict.pass, verdict.broken], [true, false, undefined], 'a scored fail, its log not broken');
  assert.notEqual(verdict.coverage, null, 'the grader still says what the run had seen');
  const printed = lines.join('\n');
  assert.match(printed, new RegExp(`harness_error ${runIdOf('L10', 'dev-01')}: provider_http_failure`));
  assert.match(printed, /attempt 1, HTTP 400: .*bad request for key \[REDACTED_API_KEY\]/);
  assert.ok(!printed.includes(KEY));
});

test('a void run is printed with the provider\'s error, and the key stays hidden', { timeout: 120_000 }, async t => {
  const at = place(t), lines = [];
  const chat = async () => new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status: 401 });
  const { options } = stubs(at, { chat });
  const runs = await batchCommand(live('L9', 'dev-01', '6'), { ...options, log: l => lines.push(l) });
  assert.deepEqual(runs.map(r => r.status), ['not_scored'], 'a void first attempt restarts once, and the restart is void too');
  const printed = lines.join('\n');
  for (const id of [runIdOf('L9', 'dev-01'), restartId(runIdOf('L9', 'dev-01'))]) assert.match(printed, new RegExp(`provider_unavailable ${id}: provider_http_failure`));
  assert.match(printed, /attempt 1, HTTP 401: .*bad key \[REDACTED_API_KEY\]/);
  assert.ok(!printed.includes(KEY));
});

test('a catalog that no longer matches the price card refuses with nothing claimed or sent', async t => {
  const at = place(t), { sent, options } = stubs(at, { price: '0.0000004' });
  await assert.rejects(batchCommand(live('L5', 'dev-01', '6'), options), /nebius_catalog_or_price_changed/);
  assert.deepEqual(sent, { catalog: 1, chat: 0 });
  assert.deepEqual(rowsOf(at.ledgerPath), { runs: [], sends: [] });
  assert.equal(existsSync(at.dir), false);
});

test('--estimate needs no key, sends nothing, claims nothing, and states the worst case against cap and ceiling', async t => {
  const at = place(t), { sent, options } = stubs(at), lines = [];
  const figures = await batchCommand(live('L6', 'dev-01,dev-02,dev-03', '6', '--estimate'), { ...options, env: {}, log: l => lines.push(l) });
  assert.deepEqual(sent, { catalog: 0, chat: 0 });
  assert.equal(existsSync(at.ledgerPath), false, 'no ledger is made');
  assert.equal(existsSync(at.dir), false);
  assert.deepEqual([figures.planned, figures.to_run, figures.worst_first_attempts_micros, figures.worst_with_restarts_micros],
    [3, 3, 1_500_000, 3_000_000]);
  assert.equal(figures.most_this_start_micros, 3_000_000);
  assert.ok(lines.some(l => l.includes('nothing was sent')));
  const capped = await batchCommand(live('L6', 'dev-01,dev-02,dev-03', '2', '--estimate'), { ...options, env: {}, log: () => {} });
  assert.equal(capped.most_this_start_micros, 2_000_000, 'the cap bounds it');
});

test('--live refuses a code policy, and --max-usd without --live', async t => {
  const at = place(t), { options } = stubs(at);
  await assert.rejects(batchCommand([...live('L7', 'dev-01', '6'), '--method', 'checklist'], options), /a --live batch runs the model/);
  await assert.rejects(batchCommand(['--batch', 'L7', '--max-usd', '6'], options), /go with --live/);
  await assert.rejects(batchCommand(live('L7', 'dev-01', '0'), options), /needs --max-usd/);
  // Ticket 45C2: which prompt a batch measures is never a default.
  await assert.rejects(batchCommand(live('L7', 'dev-01', '6').filter(a => !['--prompt', 'v3'].includes(a)), options), /needs --prompt v4 or v3, not undefined/);
  await assert.rejects(batchCommand(live('L7', 'dev-01', '6').map(a => (a === 'v3' ? 'v2' : a)), options), /needs --prompt v4 or v3, not v2/);
  await assert.rejects(batchCommand(['--batch', 'L7', '--prompt', 'v4'], options), /go with --live/);
  assert.equal(existsSync(at.dir), false);
});

// Ticket 45C2: the checklist's turns with two claims added, as prompt version 4 asks: c1 on the compare_records report
// its first turn reads, which resolves, and c2 on a window no run reads, which code cannot resolve.
const withClaims = policy => async function* claims(trigger) {
  const run = policy(trigger);
  let read = null, step = await run.next();
  while (!step.done) {
    const turn = step.value.map(([name, args]) => {
      if (name === 'compare_records') read ??= { tool: name, from: args.from, to: args.to };
      if (name !== 'propose') return [name, args];
      const claim = (id, source, filters) => ({ id, source, filters, measure: 'count', unit: 'orders', period: 'window', operation: 'value', whole: null, precision: 0 });
      return [name, { ...args, summary: `{c1}; {c2}. ${args.summary}`, claims: [claim('c1', read, []),
        claim('c2', { tool: 'store_revenue', from: 946684800, to: 946688400 }, [{ key: 'orders', value: 'paid' }])] }];
    });
    step = await run.next(yield turn);
  }
  return step.value;
};

// Rewrites a log with its header's harness version replaced, chained again, and its pin to match, as if the harness
// had changed since the batch ran; `pin` edits the pin further.
function rehashed(folder, file, pin = p => p) {
  const events = verifyChain(readFileSync(join(folder, file), 'utf8')).events;
  events[0].harness_version = ZERO;
  let prev = ZERO;
  writeFileSync(join(folder, file), `${events.map((event, seq) => {
    const line = canonicalJson({ ...event, seq, prev });
    prev = sha256(line);
    return line;
  }).join('\n')}\n`);
  const path = join(folder, 'batch.json');
  writeFileSync(path, JSON.stringify(pin({ ...JSON.parse(readFileSync(path, 'utf8')), harness_version: ZERO })));
}

test('a prompt version 4 batch pins its prompt and harness, records its claims as resolved, and replays', { timeout: 120_000 }, async t => {
  const at = place(t), chat = codeProvider(card, withClaims(methods(keys.get('dev-01')).checklist)).fetchImpl;
  const { options } = stubs(at, { chat });
  const v4 = (batch, ...more) => live(batch, 'dev-01', '6', ...more).map(a => (a === 'v3' ? 'v4' : a));
  assert.equal((await batchCommand(v4('L8', '--estimate'), { ...options, env: {}, log: () => {} })).prompt_version, sha256(AGENT_PROMPT));
  const [run] = await batchCommand(v4('L8'), { ...options, log: () => {} });
  const folder = join(at.dir, 'L8'), pin = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8'));
  assert.deepEqual([pin.prompt_version, pin.harness_version], [sha256(AGENT_PROMPT), harnessVersion({ system: AGENT_PROMPT })]);
  assert.notEqual(pin.harness_version, harnessVersion({ system: PROMPTS.v3 }));
  const file = `${run.run_id}.jsonl`, events = verifyChain(readFileSync(join(folder, file), 'utf8')).events;
  assert.equal(events[0].harness_version, pin.harness_version);
  // The claims as code resolved them, c2 kept with its reason, not refused; ticket 45D: the summary as code wrote it,
  // c1 a phrase and c2 a statement of uncertainty, with the model's own text kept beside it and in the call's intent.
  const proposal = events.find(e => e.type === 'proposal');
  assert.deepEqual(proposal.arguments.claims.map(c => c.id), ['c1', 'c2']);
  const sent = JSON.parse(events[proposal.intent].arguments).summary;
  assert.match(sent, /^\{c1\}; \{c2\}\. /);
  assert.equal(proposal.rendering.texts.summary, sent);
  assert.equal(proposal.rendering.version, RENDER_VERSION);
  assert.match(proposal.arguments.summary, new RegExp(`^Orders came to \\d+ between .* IST; ${UNCERTAIN}\\. `));
  // Pricing and approval bind to the rendered proposal.
  assert.equal(events.find(e => e.type === 'priced_proposal').proposal_hash, sha256(canonicalJson(proposal.arguments)));
  const path = join(folder, file);
  const display = decisionCard({ path, run_id: run.run_id, head: verifyChain(readFileSync(path, 'utf8')).head });
  assert.ok(display?.agent.summary.startsWith('Orders came to '));
  const [c1, c2] = proposal.claims;
  assert.deepEqual([c1.id, c1.ok, c1.unit, c1.operation], ['c1', true, 'orders', 'value']);
  assert.match(c1.source, /^results\[\d+\] compare_records$/);
  assert.deepEqual(c2, { id: 'c2', ok: false, reason: 'no store_revenue call with from 946684800 and to 946688400 was read in this run' });
  assert.equal(events.filter(e => e.type === 'proposal_retry').length, 0, 'never refused as a malformed proposal');
  assert.equal((await checkLog(join(folder, file))).status, 'reproduced');
  // e1:results and e1:watch run the recorded calls again on the pinned toolset too, so the v4 run is graded.
  const manifest = { batch: 'L8', runs: [{ run_id: run.run_id, original: { head: verifyChain(readFileSync(join(folder, file), 'utf8')).head } }] };
  const results = await batchResults(folder, { keys: JSON.parse(readFileSync(keysPath, 'utf8')), rows: loadDaily(), manifest });
  assert.deepEqual(results.runs.map(r => r.run_id), [run.run_id]);
  assert.deepEqual((await gradedLogs(folder)).map(l => l.excluded), [null]);
  // Once the harness no longer matches, the pin's prompt version still picks version 4 and its toolset, so the
  // recorded calls run again as they ran. Without it, version 3's toolset refuses the claims.
  rehashed(folder, file);
  assert.equal((await checkLog(join(folder, file))).status, 'harness_changed');
  rehashed(folder, file, p => {
    const older = { ...p };
    delete older.prompt_version;
    return older;
  });
  await assert.rejects(checkLog(join(folder, file)), /replay_mismatch: .* call_outcome\.result_sha256/);
});

test('a prompt version 3 batch pins version 3, runs version 3\'s toolset, and records no claims', { timeout: 120_000 }, async t => {
  const at = place(t), { options } = stubs(at);
  const [run] = await batchCommand(live('L9', 'dev-01', '6'), { ...options, log: () => {} });
  const folder = join(at.dir, 'L9'), pin = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8'));
  const v3 = JSON.parse(readFileSync(new URL('../e1/prompt-v3.json', import.meta.url), 'utf8'));
  assert.deepEqual([pin.prompt_version, pin.harness_version], [v3.prompt_version, v3.harness_version]);
  const events = verifyChain(readFileSync(join(folder, `${run.run_id}.jsonl`), 'utf8')).events;
  assert.equal('claims' in events.find(e => e.type === 'proposal'), false);
  assert.equal((await checkLog(join(folder, `${run.run_id}.jsonl`))).status, 'reproduced');
  // A pin written before prompt versions were pinned still matches a start under the same harness: the run is
  // skipped as closed, and the estimate is not refused.
  const older = { ...pin };
  delete older.prompt_version;
  writeFileSync(join(folder, 'batch.json'), JSON.stringify(older));
  assert.deepEqual((await batchCommand(live('L9', 'dev-01', '6'), { ...options, log: () => {} })).map(r => r.ran), [false]);
  assert.equal((await batchCommand(live('L9', 'dev-01', '6', '--estimate'), { ...options, env: {}, log: () => {} })).refused, undefined);
  assert.equal((await checkLog(join(folder, `${run.run_id}.jsonl`))).status, 'reproduced');
});
