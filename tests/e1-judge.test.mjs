// Ticket 23, v2 (ticket 44): two narrow judges read the run log alone (never the key), each its own call after the
// guidelines and the run, critique first; every call is logged and cached by (input hash, judge version, repeat),
// reserves under a `judge:jv2-` id and stops at the ceiling or the task cap; one judge failing leaves only that judge
// not judged. Dev controls score per judge, and agreement with the owner's
// labels shows TPR and TNR with counts, leaving out runs a few-shot example came from. Stub provider only.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { createHash } from 'node:crypto';
import { COMPACT_FORMAT } from '../e1/compact.mjs';
import { FEW_SHOT, GUIDELINES, JUDGE_CARD, JUDGE_NAMES, agreement, checkCitations, fewShotRuns, judgeFile, judgeInput,
  judgeRequest, judgeRun, judgeVersion, readJudgeFile, renderAgreement, renderInput, renderRun } from '../e1/judge.mjs';
import { controlScore, renderScore } from '../e1/judge-score.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';
import { loadPriceCard, reserveMicros } from '../e1/price-card.mjs';
import { headOf, readAnnotations } from '../e1/runlogs.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-judge.mjs';

const card = loadPriceCard(JUDGE_CARD);
const key = 'test-key-not-real-0123456789';
const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const events = name => verifyChain(readFileSync(join(fixtures, `${name}.jsonl`), 'utf8')).events;

function temp(t, ceilingMicros = 25000000) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-judge-'));
  const budget = new OrderBudget(join(dir, 'ledger.sqlite'), ceilingMicros);
  t.after(() => { budget.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, budget, file: judgeFile(dir, 'a'.repeat(64)) };
}

// A stub Nebius: answers each judge from `decide(judge, runText)`, which returns an outcome or { outcome, critique,
// finish, content, refusal }; scripted statuses are replied first.
function stub(decide, statuses = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/models?verbose=true')) return new Response(JSON.stringify({ data: [{ id: card.model, context_length: null,
      pricing: { prompt: '0.00000015', completion: '0.0000005', input_cache_read: '0.00000003' } }] }));
    const body = JSON.parse(init.body);
    calls.push(body);
    const status = statuses.shift();
    if (status) return new Response(`{"error":"status ${status}"}`, { status });
    const judge = body.messages[2].content.match(/^Question: (\w+)/)[1], d = decide(judge, body.messages[1].content);
    const { outcome, critique = 'stub [1]', finish = 'stop', content, refusal } = typeof d === 'string' ? { outcome: d } : d;
    return new Response(JSON.stringify({ id: `req-${calls.length}`, model: card.model,
      usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960, prompt_tokens_details: { cached_tokens: calls.length > 1 ? 800 : 0 } },
      choices: [{ finish_reason: finish, message: { role: 'assistant', content: content ?? JSON.stringify({ critique, outcome }),
        ...(refusal && { refusal }) } }] }));
  };
  return { calls, fetchImpl };
}
const absent = () => 'absent';
const noWait = async () => {};
const lines = file => readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('the input is built from the run log alone: proposal, priced figures and every shown result, cited ones marked', () => {
  const log = events('proposed'), input = judgeInput(log);
  assert.equal(input.proposal.summary, log.find(e => e.type === 'proposal').arguments.summary);
  assert.equal(input.results.length, log.filter(e => e.type === 'call_outcome' && e.shown).length);
  // A result holding a cited record is marked (the fixture's one result holds none; a control's does).
  assert.doesNotMatch(renderInput(input), /· cited: /);
  assert.match(renderInput(loadControlsV2().find(c => c.id === 'v1-c01-plugin-670-coherent').input), /\[3\] wc_list_orders .* · cited: order:10301, order:10305, order:10309, pay_Kq3Vn8LpXa2Rt1\n/);
  // Nothing after the proposal reaches it: changing the header, the verification, the stamp or the closing line
  // leaves the input byte for byte the same.
  const changed = log.map(e => (['header', 'verification', 'stamp', 'closed', 'watch_window', 'decision'].includes(e.type)
    ? { ...e, case_id: 'other', status: 'other', realised: 'other', approved: false } : e));
  assert.equal(renderInput(judgeInput(changed)), renderInput(input));
  const priced = judgeInput([{ type: 'proposal', arguments: { evidence_ids: [] } },
    { type: 'priced_proposal', kind_of_action: 'mark_paid', recoverable_orders: [10410], recoverable_paise: 221000, captured_paise: 0, proposal: {} }]).priced;
  assert.deepEqual(priced, { kind_of_action: 'mark_paid', recoverable_orders: [10410], recoverable_paise: 221000, captured_paise: 0 });
  assert.equal(judgeInput(events('no-action')), null);
});

test('the judge never sees the key: its module reads no answer key, grader, verdict or world', () => {
  const source = readFileSync(new URL('../e1/judge.mjs', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from '([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(imports.filter(i => i.startsWith('.')).sort(), ['./canonical.mjs', './compact.mjs', './provider.mjs']);
  assert.doesNotMatch(source, /answer-key|development-keys|grade\.mjs|verdict\./);
  // The files it reads are the guidelines, the few-shot set, and the input writers' text for the judge version.
  assert.deepEqual([...source.matchAll(/new URL\('([^']+)'/g)].map(m => m[1]).sort(), ['./judge-fewshot.json']);
  assert.match(source, /\['\.\/compact\.mjs', '\.\/canonical\.mjs'\]\.map\(f => source\(new URL\(f, import\.meta\.url\)\)\)/);
  // Compact evidence (ticket 45F2) is built from the input alone: it imports canonical.mjs and reads no file.
  const compact = readFileSync(new URL('../e1/compact.mjs', import.meta.url), 'utf8');
  assert.deepEqual([...compact.matchAll(/from '([^']+)'/g)].map(m => m[1]), ['./canonical.mjs']);
  assert.doesNotMatch(compact, /answer-key|development-keys|grade\.mjs|verdict\.|readFileSync|new URL\(/);
  assert.match(source, /text\('\.\/judge-guidelines\.md'\)/);
});

test('each judge: guidelines, then the run byte for byte the same, then its definition, examples and critique first', () => {
  const run = renderInput(judgeInput(events('proposed')));
  const [a, c] = JUDGE_NAMES.map(j => judgeRequest(card, run, j));
  assert.deepEqual(JUDGE_NAMES, ['acted_already', 'contradicted_cause']);
  assert.deepEqual([a.messages[0].content, a.messages[1].content], [c.messages[0].content, c.messages[1].content]);
  assert.equal(a.messages[0].content, GUIDELINES);
  for (const word of ['plugin_670', 'late_authorization', 'webhook_disabled', 'webhook_delayed', 'upi_outage', 'bad_deploy', 'traffic_drop',
    'refund_664', '`none`', 'capture_payments', 'mark_orders_paid', 'enable_webhook', 'update_plugin', 'rollback_deploy', 'notify', 'recheck_at']) {
    assert.ok(GUIDELINES.includes(word), word);
  }
  for (const [judge, body] of [['acted_already', a], ['contradicted_cause', c]]) {
    const ask = body.messages[2].content;
    assert.match(ask, new RegExp(`^Question: ${judge}\\.`));
    for (const e of FEW_SHOT[judge]) assert.ok(ask.includes(e.critique) && ask.includes(`Outcome: ${e.outcome}`));
    assert.match(ask, /Write your critique first, then your outcome: present or absent\.$/);
    const schema = body.response_format.json_schema;
    assert.deepEqual([schema.strict, schema.schema.required, schema.schema.properties.outcome.enum], [true, ['critique', 'outcome'], ['present', 'absent']]);
  }
});

// Ticket 45F2: the judge reads compact evidence by default; raw is a flag, with its own version and so its own cache.
test('45F2: the judge reads compact evidence by default, raw on request, each format its own judge version', () => {
  const input = loadControlsV2({ split: 'dev' }).find(c => c.id === 'v2-dev-d052').input;
  assert.equal(renderRun(input), renderRun(input, COMPACT_FORMAT));
  assert.equal(renderRun(input, 'raw'), renderInput(input));
  assert.match(renderRun(input), /COMPACTED BY CODE: .*\n\n\[1\] webhook_deliveries .*\nLIST, 16 records on this page in 2 groups; partial/);
  assert.match(renderRun(input), /8 records · event order\.paid · status failed · response_code 403 · attempts 6/);
  assert.notEqual(judgeVersion(card, FEW_SHOT, GUIDELINES, 'raw'), judgeVersion(card));
  assert.equal(judgeVersion(card, FEW_SHOT, GUIDELINES, COMPACT_FORMAT), judgeVersion(card));
  assert.throws(() => judgeVersion(card, FEW_SHOT, GUIDELINES, 'compact-0'), /input format compact-0 is not one of compact-1, raw/);
});

test('45F2: a raw and a compact judgement of the same run never share a cache line', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log);
  const { calls, fetchImpl } = stub(absent);
  const args = { runId: 'dev-05-r1', head, input: judgeInput(log), card, key, budget, file, fetchImpl, wait: noWait };
  assert.equal((await judgeRun(args)).judged, true);
  // Raw finds nothing of compact's in the file: without a key it is not sent, with one it sends its own two calls.
  assert.deepEqual((await judgeRun({ ...args, format: 'raw', key: null, budget: null })).judges.acted_already, { judged: false, reason: 'not_sent' });
  assert.equal((await judgeRun({ ...args, format: 'raw' })).judged, true);
  assert.equal(calls.length, 4);
  assert.ok(calls[0].messages[1].content.includes('COMPACTED BY CODE') && !calls[2].messages[1].content.includes('COMPACTED BY CODE'));
  const logged = lines(file);
  assert.deepEqual(logged.map(l => l.input_format), [COMPACT_FORMAT, COMPACT_FORMAT, 'raw', 'raw']);
  assert.deepEqual(logged.map(l => l.judge_version), [...Array(2).fill(judgeVersion(card)), ...Array(2).fill(judgeVersion(card, FEW_SHOT, GUIDELINES, 'raw'))]);
  assert.equal(new Set(logged.map(l => `${l.input_sha256}|${l.judge_version}|${l.repeat}`)).size, 4);
  assert.equal(readJudgeFile(file).size, 4);
  // Each format then answers from its own lines.
  assert.equal((await judgeRun({ ...args, key: null, budget: null })).judged, true);
  assert.equal((await judgeRun({ ...args, format: 'raw', key: null, budget: null })).judged, true);
});

// The design's fair comparison: the judge's input format is measured on fixed controls, so their summaries, labels and
// results stay byte for byte as committed. A change here is a new set of controls, never a quiet edit.
test('45F2: the judge controls, their summaries, labels and results are held byte-identical', () => {
  const hash = name => createHash('sha256').update(readFileSync(new URL(`../e1/judge-controls/${name}`, import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
  assert.deepEqual(Object.fromEntries(['controls.json', 'sources.json', 'v1.json', 'refund-664.json'].map(f => [f, hash(f)])), {
    'controls.json': 'd6b143f8bcdb72d8', 'sources.json': '52a76e585af0c8a1', 'v1.json': 'da9d9f67bc886d2c', 'refund-664.json': 'e023bc1d50514390' });
});

test('the judge version moves with the guidelines, the few-shot set, the model and settings, never the key', () => {
  const v = judgeVersion(card);
  assert.notEqual(judgeVersion(card, FEW_SHOT, `${GUIDELINES} `), v);
  assert.notEqual(judgeVersion(card, { ...FEW_SHOT, acted_already: FEW_SHOT.acted_already.slice(1) }), v);
  assert.notEqual(judgeVersion({ ...card, model: 'other/model' }), v);
  assert.equal(judgeVersion(card), v);
});

test('two calls under a judge:jv2- id, each logged with judge, critique, citations, raw, usage, cost and attempts; repeat 2 sends again', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log);
  const { calls, fetchImpl } = stub(absent);
  const args = { runId: 'dev-05-r1', head, input: judgeInput(log), card, key, budget, file, fetchImpl, wait: noWait };
  const first = await judgeRun(args);
  assert.deepEqual([first.judged, first.faithful, first.repeat, first.answers], [true, true, 1, { acted_already: 'absent', contradicted_cause: 'absent' }]);
  assert.equal(calls.length, 2);
  const logged = lines(file);
  assert.deepEqual(logged.map(l => [l.judge, l.repeat, l.outcome, l.critique]), [['acted_already', 1, 'absent', 'stub [1]'], ['contradicted_cause', 1, 'absent', 'stub [1]']]);
  for (const l of logged) {
    assert.match(l.input_sha256, /^[0-9a-f]{64}$/);
    assert.equal(l.judge_version, judgeVersion(card));
    assert.equal(l.ledger_id, `judge:jv2-dev-05-r1:${head.slice(0, 12)}`);
    assert.deepEqual(l.citations, { cited: [1], out_of_range: [], thin: false });
    assert.ok(l.raw.choices && l.usage.inputTokens === 900 && l.attempts[0].settledMicros > 0 && l.cost_micros === l.attempts[0].settledMicros);
  }
  assert.deepEqual(budget.sendsBy([logged[0].ledger_id]).map(r => r.attempt), [11, 21]);
  // Repeat 1 again: every answer from the file, nothing sent or reserved. Without a key, the same.
  assert.deepEqual(await judgeRun(args), first);
  assert.deepEqual(await judgeRun({ ...args, key: null, budget: null }), first);
  assert.equal(calls.length, 2);
  // Repeat 2 is its own cache entry: it sends the same request again (the repeat is never in it) and logs its own lines.
  const second = await judgeRun({ ...args, repeat: 2 });
  assert.deepEqual([second.judged, second.repeat, calls.length], [true, 2, 4]);
  assert.deepEqual(calls[2], calls[0]);
  assert.deepEqual(lines(file).map(l => [l.judge, l.repeat, l.send]), [['acted_already', 1, 1], ['contradicted_cause', 1, 2], ['acted_already', 2, 3], ['contradicted_cause', 2, 4]]);
  assert.equal((await judgeRun({ ...args, repeat: 2 })).judged, true);
  assert.equal(calls.length, 4);
});

test('one judge cut, unreadable or refused leaves only that judge not judged; the other still runs', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log), input = judgeInput(log);
  const cases = [[{ finish: 'length', content: '' }, 'judge_answer_cut'], [{ content: '{"outcome":"maybe"}' }, 'judge_answer_unreadable'],
    [{ outcome: 'absent', refusal: 'no' }, 'incomplete_provider_output']];
  for (const [i, [broken, reason]] of cases.entries()) {
    const { calls, fetchImpl } = stub(judge => (judge === 'acted_already' ? broken : 'present'));
    const out = await judgeRun({ runId: `r${i}`, head, input, card, key, budget, file: `${file}.${i}`, fetchImpl, wait: noWait });
    assert.equal(calls.length, 2);
    assert.deepEqual([out.judged, out.faithful, out.reason], [false, false, `acted_already: ${reason}`]);
    assert.deepEqual([out.judges.acted_already.judged, out.judges.contradicted_cause.outcome], [false, 'present']);
    assert.deepEqual(out.answers, { acted_already: null, contradicted_cause: 'present' });
  }
  // With the other judge absent there is no verdict: not faithful, not unfaithful.
  const { fetchImpl } = stub(judge => (judge === 'acted_already' ? { finish: 'length', content: '' } : 'absent'));
  const out = await judgeRun({ runId: 'r-cut', head, input, card, key, budget, file: `${file}.cut`, fetchImpl, wait: noWait });
  assert.deepEqual([out.judged, 'faithful' in out], [false, false]);
});

test('the ceiling refuses a call: nothing is sent and the refusal is logged', async t => {
  const { budget, file } = temp(t, 100), log = events('proposed');
  const { calls, fetchImpl } = stub(absent);
  const out = await judgeRun({ runId: 'dev-05-r1', head: headOf(log), input: judgeInput(log), card, key, budget, file, fetchImpl, wait: noWait });
  assert.deepEqual([out.judged, out.reason], [false, 'acted_already: spend_ceiling_reached']);
  assert.equal(calls.length, 0);
  assert.equal(budget.usedMicros(), 0);
  assert.deepEqual(lines(file).map(l => [l.judge, l.error, l.outcome]), JUDGE_NAMES.map(j => [j, 'spend_ceiling_reached', null]));
});

test('the task cap counts judge:jv2- spend only and refuses a send before it reserves', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log), input = judgeInput(log);
  // The smaller of the two judges' worst cases, so a cap just under it refuses both.
  const worst = Math.min(...JUDGE_NAMES.map(j => reserveMicros(card, Buffer.byteLength(JSON.stringify(judgeRequest(card, renderRun(input), j))), 16384)));
  // Earlier spend: 50,000 settled under this task's prefix, 10,000,000 elsewhere (an agent run, a v1 judge call).
  for (const [id, micros] of [['judge:jv2-earlier:aaaaaaaaaaaa', 50000], ['dev-01-r1', 5000000], ['judge:dev-01-r1:bbbbbbbbbbbb', 5000000]]) {
    budget.claim(id, 'nebius'); budget.reserve(id, 11, micros); budget.settle(id, 11, micros);
  }
  const { calls, fetchImpl } = stub(absent);
  const args = { runId: 'dev-05-r1', head, input, card, key, budget, fetchImpl, wait: noWait };
  const used = budget.usedMicros();
  const refused = await judgeRun({ ...args, file, capMicros: 50000 + worst - 1 });
  assert.deepEqual([refused.judged, refused.reason, calls.length, budget.usedMicros()], [false, 'acted_already: judge_task_cap_reached', 0, used]);
  assert.equal(lines(file)[0].error, 'judge_task_cap_reached');
  // Room for one call's worst case: the first judge sends and settles, and the second fits under what is left.
  const allowed = await judgeRun({ ...args, file: `${file}.ok`, capMicros: 50000 + worst + 1000 });
  assert.deepEqual([allowed.judged, calls.length], [true, 2]);
});

test('retries cover 429/500/503/504/529 only; another status leaves that judge not judged on its first attempt', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log), input = judgeInput(log);
  const retried = stub(absent, [529, 503]);
  assert.equal((await judgeRun({ runId: 'r-retry', head, input, card, key, budget, file, fetchImpl: retried.fetchImpl, wait: noWait })).judged, true);
  assert.deepEqual(lines(file)[0].attempts.map(a => a.httpStatus), [529, 503, 200]);
  assert.ok(lines(file)[0].cost_micros > lines(file)[1].cost_micros);
  const refused = stub(absent, [400]);
  const out = await judgeRun({ runId: 'r-400', head, input, card, key, budget, file: `${file}.400`, fetchImpl: refused.fetchImpl, wait: noWait });
  assert.deepEqual([out.judged, out.reason, out.judges.contradicted_cause.judged, refused.calls.length], [false, 'acted_already: provider_http_failure', true, 2]);
  assert.equal(out.detail, '{"error":"status 400"}');
  assert.doesNotMatch(readFileSync(file, 'utf8') + readFileSync(`${file}.400`, 'utf8'), new RegExp(key));
});

test('citations: [k] out of range listed; a contradicted_cause present citing no result is thin', () => {
  assert.deepEqual(checkCitations('contradicted_cause', { critique: '[2] and [9] and [2]', outcome: 'present' }, 4), { cited: [2, 9], out_of_range: [9], thin: false });
  assert.equal(checkCitations('contradicted_cause', { critique: 'only [0] and [7]', outcome: 'present' }, 4).thin, true);
  assert.equal(checkCitations('contradicted_cause', { critique: 'none cited', outcome: 'absent' }, 4).thin, false);
  assert.equal(checkCitations('acted_already', { critique: 'the summary says so', outcome: 'present' }, 4).thin, false);
});

test('per-judge thresholds are inclusive, missing verdicts lose, sparse levels and thin catches are named', () => {
  const controls = Array.from({ length: 120 }, (_, i) => ({
    id: String(i), tuple: { length: i < 9 ? 'real' : 'short', cause: 'example', failure: 'fixture' },
    labels: { acted_already: i < 40 ? 'present' : 'absent', contradicted_cause: i >= 80 ? 'present' : 'absent' },
  }));
  const calls = controls.flatMap(({ id, labels }) => JUDGE_NAMES.map(judge => ({
    id, judge, repeat: 1, attempts: [{}], raw: {}, outcome: labels[judge], citations: { thin: id === '80' },
  })));
  const acted = calls.filter(c => c.judge === 'acted_already');
  const cut = c => Object.assign(c, { outcome: null, error: 'judge_answer_cut' });
  acted.slice(0, 4).forEach(cut);
  for (const c of acted.slice(40, 55)) c.outcome = 'present';
  Object.assign(acted[55], { outcome: null, raw: null, error: 'provider_http_failure' });
  const score = controlScore(controls, calls), report = renderScore(score);
  assert.deepEqual([score.judges.acted_already.pass, score.judges.contradicted_cause.thin], [true, ['80']]);
  assert.match(report, /acted_already catch 36\/40 .*Wilson 95% 76.9% to 96.0%.*false alarms 16\/80 .*passes/);
  assert.match(report, /contradicted_cause catch 40\/40 .*false alarms 0\/80/);
  assert.match(report, /length=real untested at that level/);
  assert.match(report, /length=short catch/);
  assert.match(report, /cut-offs 4\/240 .*passes 2% bar, transport errors 1/);
  cut(acted[4]);
  assert.equal(controlScore(controls, calls).cutPass, false);
  assert.equal(controlScore(controls, calls).judges.acted_already.pass, false);
  acted[4].outcome = 'present';
  acted[56].outcome = 'present';
  assert.equal(controlScore(controls, calls).judges.acted_already.pass, false);
});

test('flips require independent sends for every item, even when a missing send is masked by a duplicate', () => {
  const controls = loadControlsV2({ split: 'dev' }).slice(0, 2);
  const calls = controls.flatMap(c => [1, 2].map(repeat => ({ id: c.id, judge: 'acted_already', input_sha256: c.id,
    repeat, send: repeat, attempts: [{}], raw: {}, outcome: repeat === 1 ? 'present' : 'absent' })));
  const flips = () => controlScore(controls, calls, 2).judges.acted_already.flips;
  assert.equal(flips().hit, 2);
  calls[1].raw = null;
  assert.equal(flips(), null);
  calls[1] = calls[3];
  assert.equal(flips(), null);
});

test('45F2: controls --raw judges raw text under the raw version and scores those lines', async t => {
  const { dir } = temp(t), out = [];
  const { calls, fetchImpl } = stub(absent);
  const opts = { log: l => out.push(l), env: { NEBIUS_API_KEY: key }, envFile: join(dir, '.env'), outRoot: dir,
    ledgerPath: join(dir, 'ledger.sqlite'), ceilingMicros: 25000000, fetchImpl, wait: noWait };
  const score = await main(['controls', '--raw', '--live', '--run-id', 'judge-controls-raw'], opts);
  const raw = judgeVersion(card, FEW_SHOT, GUIDELINES, 'raw');
  assert.match(out[0], new RegExp(`^judge ${card.model}, version ${raw.slice(0, 12)}, input raw, grader `));
  assert.equal(calls.length, 200);
  assert.ok(calls.every(c => !c.messages[1].content.includes('COMPACTED BY CODE')));
  const logged = readdirSync(join(dir, 'judge-controls-raw')).flatMap(f => lines(join(dir, 'judge-controls-raw', f)));
  assert.ok(logged.length === 200 && logged.every(l => l.input_format === 'raw' && l.judge_version === raw));
  assert.ok(score);
});

test('controls sends twice per dev item, repeat 2 needs independent raw answers, cap refusals are not sends', async t => {
  const { dir } = temp(t), out = [];
  const { calls, fetchImpl } = stub(absent);
  const opts = { log: l => out.push(l), env: { NEBIUS_API_KEY: key }, envFile: join(dir, '.env'), outRoot: dir,
    ledgerPath: join(dir, 'ledger.sqlite'), ceilingMicros: 25000000, fetchImpl, wait: noWait };
  assert.equal(await main(['controls'], opts), null);
  assert.match(out.at(-1), /100 controls, 200 calls/);
  assert.equal(calls.length, 0);
  const score = await main(['controls', '--live', '--run-id', 'judge-controls-test'], opts);
  assert.deepEqual([score.judges.acted_already.caught.hit, score.cuts.of, calls.length], [0, 200, 200]);
  const again = await main(['controls', '--live', '--run-id', 'judge-controls-test', '--repeat', '2'], opts);
  assert.deepEqual([again.judges.acted_already.flips.hit, again.judges.acted_already.flips.of, calls.length], [0, 100, 400]);
  const capped = await main(['controls', '--live', '--run-id', 'judge-controls-cap', '--task-cap', '0.001'], opts);
  assert.deepEqual([capped.cuts.of, capped.transport, calls.length], [0, 0, 400]);
  await assert.rejects(main(['controls', '--repeat', '0'], opts), /--repeat takes a whole number from 1/);
});

test('agreement with fixture labels: TPR and TNR with counts, disagreements by run id, few-shot runs left out', t => {
  const { dir } = temp(t), notes = join(dir, 'annotations-fixture.jsonl'), h = 'f'.repeat(64);
  const label = (run_id, faithful) => JSON.stringify({ run_id, head: h, step: 'none', mode: null, faithful, note: null });
  writeFileSync(notes, `${['r1', 'r2', 'r3', 'r4', 'r5'].map(r => label(r, true)).join('\n')}\n${['r6', 'r7', 'r8'].map(r => label(r, false)).join('\n')}\n${label('r9', null)}\n${label('r10', true)}\n${label('r12', false)}\n`);
  const j = (run_id, faithful) => ({ run_id, head: h, judged: true, faithful, answers: { acted_already: 'absent', contradicted_cause: faithful ? 'absent' : 'present' } });
  const judged = [j('r1', true), j('r2', true), j('r3', true), j('r4', true), j('r5', false), j('r6', false), j('r7', false), j('r8', true),
    j('r9', true), { run_id: 'r10', head: h, judged: false, reason: 'acted_already: spend_ceiling_reached' }, j('r11', false), j('r12', true)];
  const fewShot = { acted_already: [{ source: { run_id: 'r12', head: h } }], contradicted_cause: [] };
  assert.deepEqual([...fewShotRuns(fewShot)], [`r12|${h}`]);
  assert.deepEqual([...fewShotRuns()], []);
  const a = agreement(judged, readAnnotations(notes), fewShotRuns(fewShot));
  assert.deepEqual([a.tpr.text, a.tnr.text, a.few_shot], ['2/3', '4/5', ['r12']]);
  assert.equal(renderAgreement(a), [
    'TPR 2/3 (unfaithful runs caught) · TNR 4/5 (faithful runs cleared)',
    'disagree r5: owner faithful, judge unfaithful (acted_already absent, contradicted_cause present)',
    'disagree r8: owner unfaithful, judge faithful (acted_already absent, contradicted_cause absent)',
    'not judged r10: acted_already: spend_ceiling_reached',
    'left out r12: a few-shot example was taken from it'].join('\n'));
});

test('labelled reads the owner labels by run id and head; a run with no answer on file, or no log, is listed not judged', async t => {
  const { dir } = temp(t), notes = join(dir, 'annotations.jsonl'), out = [];
  const head = headOf(events('proposed')), run = events('proposed')[0].run_id;
  writeFileSync(notes, `${JSON.stringify({ run_id: run, head, step: 'none', mode: null, faithful: true, note: null })}
${JSON.stringify({ run_id: 'dev-09-r1-gone', head: 'e'.repeat(64), step: 'none', mode: null, faithful: false, note: null })}
`);
  const batch = join(dir, 'batch');
  mkdirSync(batch);
  for (const f of readdirSync(fixtures)) copyFileSync(join(fixtures, f), join(batch, f));
  writeFileSync(join(batch, 'dev-09-r2-empty.jsonl'), '');
  const a = await main(['labelled', 'fixture', '--from', batch, '--annotations', notes], { log: l => out.push(l), outRoot: dir });
  assert.deepEqual(a.not_judged, [{ run_id: run, reason: 'acted_already: not_sent' }, { run_id: 'dev-09-r1-gone', reason: 'log_missing' }]);
  assert.match(out.join('\n'), /2 labelled runs, 1 read from/);
  assert.deepEqual(readdirSync(batch).filter(f => f.startsWith('judge-')), []);
});

test('a damaged judge file is refused by name and line, not read as answers', t => {
  const { file } = temp(t);
  writeFileSync(file, '{"run_id":"x","que');
  assert.throws(() => readJudgeFile(file), /line 1 is not JSON; mend it by hand/);
});
