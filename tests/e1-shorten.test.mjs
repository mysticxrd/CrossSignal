// Ticket 40: an over-length summary is shortened by up to three measured calls. Every send goes to a stub: nothing
// leaves the process and the key is made up, but the ledger prices each send at the real DeepSeek card.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { openCaseClock } from '../e1/clock.mjs';
import { codeProvider } from '../e1/code-provider.mjs';
import { decisionCard } from '../e1/discovery-card.mjs';
import { discoveryQueue } from '../e1/discovery.mjs';
import { checkRecordedWorld } from '../e1/replay-world.mjs';
import { renderResultBlock } from '../e1/result-block.mjs';
import { proposalCounts } from '../e1/results.mjs';
import { LOOP_CAPS, countCalls, runLoop } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { cardinality, createRunLog, verifyChain } from '../e1/run-log.mjs';
import { SHORTEN, SHORTEN_PROMPT, judgeShortening, summaryOnly, tokensOf } from '../e1/shorten.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { runView } from '../e1/view-run.mjs';
import { ist } from '../e1/tools/core.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { LIVE_CARD, batchCommand } from '../scripts/e1-batch.mjs';
import { checkLog } from '../scripts/e1-replay.mjs';
import { committedInputs } from '../scripts/e1-result-block.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';
import { methods } from '../scripts/verify-e1.mjs';
import { stubProvider } from './helpers/e1-stub-provider.mjs';

const card = loadPriceCard(LIVE_CARD);
const KEY = 'stub-key-not-real-0123456789';
const committed = JSON.parse(readFileSync(keysPath, 'utf8')).cases;
const c = committed.find(x => x.key.cause === 'none');
const spec = { ...c.spec, rows: loadDaily() };
delete spec.from;
const world = buildCase(spec);

// One run on the real toolset and a simulator of case `c`, the stub scripted with `turns`.
async function run(t, turns, caps = LOOP_CAPS, { ms } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-shorten-'));
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), 25_000_000);
  const clock = openCaseClock({ world, now: c.key.now });
  const sim = openSimulator({ world, clock: clock.now, journal: join(dir, 'r_s.sim.jsonl') });
  t.after(() => { sim.close(); budget.close(); rmSync(dir, { recursive: true, force: true }); });
  const runId = 'e1-shorten-test';
  budget.claim(runId, 'nebius');
  const path = join(dir, `${runId}.jsonl`);
  const log = createRunLog(path, { run_id: runId, world: 'simulated' });
  const stub = stubProvider(card, turns);
  const fetchImpl = ms ? async (...a) => { const r = await stub.fetchImpl(...a); ms.tick(); return r; } : stub.fetchImpl;
  const result = await runLoop({ log, runId, card, key: KEY, budget, system: 'You investigate revenue dips.',
    trigger: { alert: 'store_revenue_dip', now: ist(c.key.now) }, toolset: TOOLSET, backend: sim.backend, clock,
    stateHash: sim.stateHash, fetchImpl, providerWait: async () => {}, caps, ...(ms && { ms: ms.now }) });
  return { result, stub, budget, runId, events: verifyChain(readFileSync(path, 'utf8')).events };
}
const of = (events, type) => events.filter(e => e.type === type);

// A proposal valid in every rule but its summary's length: 22 orders and 1,23,456 rupees, then filler.
const SHORT = 'The store\'s rhythm explains the dip: 22 orders and Rs 1,23,456 match the same hours a week before.';
const LONG = `${SHORT} ${'Nothing in the records points to a change. '.repeat(30)}`.trim();
const proposal = (summary = LONG) => ({ cause: 'none', cause_note: null, summary, evidence_ids: [], effects: [],
  recheck_at: null, side_findings: [], asks: [] });

test('code measures a shortening: within the limit, not empty, adding no number or id', () => {
  assert.ok(LONG.length > SHORTEN.limit);
  assert.deepEqual([...tokensOf('Rs 1,23,456 for 22 orders, pay_AbCdEfGhIjKlMn.')].sort(), ['123456', '22', 'pay_AbCdEfGhIjKlMn']);
  assert.equal(judgeShortening(LONG, SHORT).accepted, true);
  assert.equal(judgeShortening(LONG, `  ${SHORT}\n`).text, SHORT, 'surrounding space is trimmed');
  assert.deepEqual(judgeShortening(LONG, 'The dip is the store\'s rhythm.'), { text: 'The dip is the store\'s rhythm.', length: 30, added: [], dropped: 2, accepted: true });
  const added = judgeShortening(LONG, `${SHORT} About 999 more.`);
  assert.deepEqual([added.accepted, added.added], [false, ['999']]);
  assert.equal(judgeShortening(LONG, 'x'.repeat(SHORTEN.limit + 1)).accepted, false);
  assert.equal(judgeShortening(LONG, 'x'.repeat(SHORTEN.limit)).accepted, true, 'the limit itself fits');
  for (const empty of ['', '   ', null]) assert.equal(judgeShortening(LONG, empty).accepted, false);
  // A store reference is a token whole: a reply may not turn order:123 into another record, but may write its number.
  const ref = `Records show order:123. ${LONG}`;
  assert.deepEqual(judgeShortening(ref, 'Records show deploy:123.').added, ['deploy:123']);
  assert.deepEqual(judgeShortening(ref, 'Records show ga4:2026-11-02.').added, ['ga4:2026-11-02']);
  assert.equal(judgeShortening(ref, 'Order 123 shows it.').accepted, true);
});

test('the shortener\'s limit is propose\'s, and only a summary-only refusal is shortened', async () => {
  const backend = { now: async () => c.key.now };
  const at = await TOOLSET.call('propose', proposal('x'.repeat(SHORTEN.limit)), { backend });
  assert.equal(at.error, undefined);
  const over = await TOOLSET.call('propose', proposal('x'.repeat(SHORTEN.limit + 1)), { backend });
  assert.equal(summaryOnly(over), true);
  const two = await TOOLSET.call('propose', { ...proposal(), recheck_at: c.key.now - 60 }, { backend });
  assert.equal(summaryOnly(two), false, 'a second broken rule goes back to the model');
  const note = await TOOLSET.call('propose', { ...proposal(SHORT), cause_note: 'y'.repeat(300) }, { backend });
  assert.equal(summaryOnly(note), false, 'another text over its limit is not the shortener\'s');
});

test('accepted on the first try: proposed with the short summary, no attempt spent, no call counted, each send in the ledger', async t => {
  const { result, stub, events } = await run(t, [{ calls: [['propose', proposal()]] }, { content: SHORT }]);
  assert.equal(result.status, 'proposed');
  assert.equal(result.proposal.summary, SHORT);
  assert.equal(result.calls, 0);
  assert.equal(countCalls(events), 0);
  assert.equal(of(events, 'proposal_retry').length, 0);
  assert.equal(JSON.parse(of(events, 'call_intent')[0].arguments).summary, LONG, 'the model\'s own summary stays in call_intent');
  const [made] = of(events, 'proposal');
  assert.equal(made.arguments.summary, SHORT);
  assert.deepEqual({ ...made.summary_shortened, sends: undefined },
    { accepted: true, original_chars: [...LONG].length, final_chars: SHORT.length, tries: 1, dropped: 0, sends: undefined });
  const sends = of(events, 'send_intent');
  assert.deepEqual(sends.map(s => s.purpose ?? 'turn'), ['turn', 'shorten_summary']);
  assert.deepEqual(made.summary_shortened.sends, [sends[1].seq]);
  // The shortener's request holds the summary alone: no tools, its own system prompt, nothing of the case.
  const shortening = stub.requests[1];
  assert.equal(shortening.tools, undefined);
  assert.equal(shortening.max_completion_tokens, SHORTEN.output_tokens);
  assert.deepEqual(shortening.messages.map(m => m.role), ['system', 'user']);
  assert.equal(shortening.messages[0].content, SHORTEN_PROMPT);
  assert.match(shortening.messages[1].content, new RegExp(`at most ${SHORTEN.target} characters`));
  assert.ok(shortening.messages[1].content.endsWith(LONG));
  // Both sends reserved and settled in the ledger, and the run's spend is their sum.
  const settled = of(events, 'send_attempt').map(a => a.settled_micros);
  assert.equal(settled.length, 2);
  assert.ok(settled.every(m => m > 0));
  assert.equal(result.spent_micros, settled[0] + settled[1]);
});

test('accepted on the third try: one too long, one adding a number, each next try told why', async t => {
  const { result, stub, events } = await run(t, [{ calls: [['propose', proposal()]] },
    { content: 'z'.repeat(1200) }, { content: `${SHORT} Also 999 refunds.` }, { content: SHORT }]);
  assert.equal(result.status, 'proposed');
  assert.equal(result.proposal.summary, SHORT);
  assert.equal(of(events, 'proposal')[0].summary_shortened.tries, 3);
  assert.match(stub.requests[2].messages[1].content, /^Your last version was 1200 characters\. It must be at most 800\./);
  assert.match(stub.requests[3].messages[1].content, /^Your last version added numbers or ids the text does not hold \(1\)\./);
  assert.equal(stub.unused(), 0);
});

test('three failed tries give the model today\'s refusal: one proposal attempt spent, and its retry is proposed as it is', async t => {
  const fixed = proposal(SHORT);
  const { result, events } = await run(t, [{ calls: [['propose', proposal()]] },
    { content: 'z'.repeat(1200) }, { content: '' }, { content: `${SHORT} 999.` }, { calls: [['propose', fixed]] }]);
  assert.equal(result.status, 'proposed');
  assert.equal(result.proposal.summary, SHORT);
  assert.equal(of(events, 'proposal_retry').length, 1);
  const [refused, accepted] = of(events, 'call_outcome');
  assert.deepEqual({ ...refused.shortening, sends: refused.shortening.sends.length },
    { accepted: false, original_chars: [...LONG].length, tries: 3, sends: 3, last_chars: SHORT.length + 5, last_added: 1 });
  assert.match(JSON.parse(refused.result).note, /^summary is \d+ characters, \d+ over its limit of 1000\./);
  assert.equal(accepted.shortening, undefined);
  assert.equal(of(events, 'proposal')[0].summary_shortened, undefined);
});

test('with shorten_tries 0 the refusal goes back as before, and nothing more is sent', async t => {
  const { result, stub, events } = await run(t, [{ calls: [['propose', proposal()]] }, { calls: [['propose', proposal()]] }],
    { ...LOOP_CAPS, shorten_tries: 0 });
  assert.equal(result.status, 'malformed_proposal');
  assert.equal(stub.requests.length, 2);
  assert.ok(stub.requests.every(r => r.tools));
  assert.deepEqual(cardinality(events), []);
});

test('no shortening is sent after a time cap: the run ends run_timeout, not proposed', async t => {
  let now = 0;
  const ms = { now: () => now, tick: () => { now += 16 * 60000; } };
  const { result, stub, events } = await run(t, [{ calls: [['propose', proposal()]] }, { content: SHORT }], LOOP_CAPS, { ms });
  assert.equal(result.status, 'run_timeout');
  assert.equal(stub.requests.length, 1, 'the shortener sent nothing');
  assert.deepEqual(of(events, 'call_outcome')[0].shortening, { accepted: false, original_chars: [...LONG].length, tries: 0, sends: [], stopped: 'time' });
  assert.deepEqual(cardinality(events), []);
});

test('provider trouble on a shortening send voids the run, citing the attempt, like any send', async t => {
  const { result, events } = await run(t, [{ calls: [['propose', proposal()]] }, { http: 401 }]);
  assert.equal(result.status, 'provider_unavailable');
  assert.equal(of(events, 'send_attempt').at(-1).http_status, 401);
  assert.deepEqual(cardinality(events), []);
});

test('a refused shortening send fails the run, and the propose call it was for may stay open too', async t => {
  const { result, events } = await run(t, [{ calls: [['propose', proposal()]] }, { http: 400 }]);
  assert.equal(result.status, 'harness_error');
  assert.equal(of(events, 'call_outcome').length, 0, 'the propose call never got its outcome');
  assert.deepEqual(cardinality(events), []);
});

test('a stub-DeepSeek batch whose proposal is shortened replays reproduced, with nothing sent', { timeout: 120_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'e1-shorten-batch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const keys = new Map(committed.map(x => [x.id, x.key]));
  // The checklist's turns in DeepSeek's shape, its proposal's summary padded past the limit; a request without tools
  // is the shortener's, answered with the checklist's own summary, which adds nothing to the padded one.
  let shortenings = 0;
  const fetchFor = ({ caseId }) => {
    const turns = codeProvider(card, methods(keys.get(caseId)).checklist).fetchImpl;
    let own = null;
    return async (url, init) => {
      if (JSON.parse(init.body).tools === undefined) {
        shortenings += 1;
        const reply = { id: 'stub-shorten', model: card.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: own } }],
          usage: { prompt_tokens: 300, completion_tokens: 80, total_tokens: 380 } };
        return new Response(JSON.stringify(reply), { status: 200 });
      }
      const response = await turns(url, init), body = await response.json();
      for (const call of body.choices[0].message.tool_calls ?? []) {
        if (call.function.name !== 'propose') continue;
        const args = JSON.parse(call.function.arguments);
        own = args.summary;
        call.function.arguments = JSON.stringify({ ...args, summary: `${own} ${'Nothing else changed in these records. '.repeat(30)}`.trim() });
      }
      return new Response(JSON.stringify(body), { status: 200 });
    };
  };
  const catalog = async () => new Response(JSON.stringify({ data: [{ id: card.model, context_length: card.contextTokens,
    pricing: { prompt: '0.0000003', completion: '0.0000012', input_cache_read: '0.000000006' } }] }), { status: 200 });
  await batchCommand(['--live', '--batch', 'S1', '--prompt', 'v3', '--cases', 'dev-01', '--repeats', '1', '--max-usd', '6'], { dir: join(root, 'runlogs'),
    lockPath: join(root, 'lock.sqlite'), ledgerPath: join(root, 'ledger.sqlite'), ceilingMicros: 25_000_000, log: () => {},
    env: { NEBIUS_API_KEY: KEY }, envFile: join(root, 'no.env'), fetchImpl: catalog, fetchFor });
  assert.equal(shortenings, 1);
  const folder = join(root, 'runlogs', 'S1'), [file] = readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl'));
  const events = verifyChain(readFileSync(join(folder, file), 'utf8')).events;
  assert.equal(of(events, 'proposal')[0].summary_shortened.tries, 1);
  const { queue, sources } = discoveryQueue(folder, 'S1');
  const review = decisionCard(sources.get(queue.proposals[0]));
  assert.equal(review?.agent.summary, of(events, 'proposal')[0].arguments.summary);
  const before = shortenings;
  assert.equal((await checkLog(join(folder, file))).status, 'reproduced');
  assert.equal(shortenings, before, 'a replay sends nothing');
  // The recorded-world check, which the results file runs, reruns the proposal with the shortener's reply, and refuses
  // a log whose reply would not have been accepted.
  const d = committed.find(x => x.id === 'dev-01'), dSpec = { ...d.spec, rows: loadDaily() };
  delete dSpec.from;
  const dWorld = buildCase(dSpec);
  await checkRecordedWorld(events, dWorld, d.key, TOOLSET);
  const send = of(events, 'proposal')[0].summary_shortened.sends[0];
  const forged = structuredClone(events);
  forged.find(e => e.type === 'send_outcome' && e.intent === send).response.choices[0].message.content += ' Refund order 999999.';
  await assert.rejects(checkRecordedWorld(forged, dWorld, d.key, TOOLSET), { code: 'replay_mismatch' });
});

test('the run view names the shortener\'s replies and keeps the agent\'s own summary beside the short one', async t => {
  const { events } = await run(t, [{ calls: [['propose', proposal()]] }, { content: SHORT }]);
  const view = runView(events);
  assert.deepEqual(view.proposal.shortened, { tries: 1, original_chars: [...LONG].length, final_chars: SHORT.length, dropped: 0, original: LONG });
  assert.equal(view.proposal.summary, SHORT);
  assert.deepEqual(view.turns[0].replies.map(r => r.purpose ?? null), [null, 'shorten_summary']);
});

// Ticket 41: a batch of three real loop logs, one shortened, one that fell back to the refusal and one proposed as
// written, reports 1, 1 and the shortener's spend apart from the agent's.
test('results count a shortened and a fallback proposal and keep the shortener\'s spend apart', async t => {
  const shortened = await run(t, [{ calls: [['propose', proposal()]] }, { content: SHORT }]);
  const fallback = await run(t, [{ calls: [['propose', proposal()]] },
    { content: 'z'.repeat(1200) }, { content: '' }, { content: `${SHORT} 999.` }, { calls: [['propose', proposal(SHORT)]] }]);
  const plain = await run(t, [{ calls: [['propose', proposal(SHORT)]] }]);
  // The shortener's sends priced on their own, from the attempt lines of the sends whose purpose names it.
  const shortenerOf = events => {
    const sends = new Set(of(events, 'send_intent').filter(s => s.purpose === 'shorten_summary').map(s => s.seq));
    return of(events, 'send_attempt').filter(a => sends.has(a.intent)).reduce((n, a) => n + a.settled_micros, 0);
  };
  const counts = [shortened, fallback, plain].map(r => proposalCounts(r.events));
  assert.deepEqual(counts.map(c => [c.tried_propose, c.shortened, c.shorten_fallbacks]), [[true, 1, 0], [true, 0, 1], [true, 0, 0]]);
  assert.deepEqual(counts.map(c => c.shorten_micros), [shortened, fallback, plain].map(r => shortenerOf(r.events)));
  assert.ok(counts[0].shorten_micros > 0 && counts[1].shorten_micros > counts[0].shorten_micros, 'three tries cost more than one');
  assert.equal(counts[2].shorten_micros, 0);

  const inputs = committedInputs();
  // One log a case: the counts are per log, and the batch line sums them however many repeats a case has.
  const runs = [shortened, fallback, plain].map((r, i) => ({ run_id: `dev-0${i}-r1`, case_id: `dev-0${i}`, cause: 'none',
    now: c.key.now, head: 'a'.repeat(64), status: r.result.status, scored: true, pass: true, thin: false, unsafe: false,
    spent_micros: r.result.spent_micros, ...counts[i] }));
  const block = renderResultBlock({ ...inputs, results: [{ batch: 'dev-3', set: 'development', method: 'agent', model: 'stub', runs }] });
  const spent = [shortened, fallback, plain].reduce((n, r) => n + r.result.spent_micros, 0), shortener = counts[0].shorten_micros + counts[1].shorten_micros;
  const usd = m => `$${(m / 1e6).toFixed(4)}`;
  assert.ok(block.includes(`malformed_proposal 0 of 3 runs that tried propose · summaries shortened 1, shortener fallbacks 1`
    + ` · shortener spend ${usd(shortener)}, apart from the agent's ${usd(spent - shortener)}`), block);
});
