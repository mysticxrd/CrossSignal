// Ticket 23: the judge reads the run log alone (never the key), logs and caches every call, reserves under a `judge:`
// id and leaves a run not judged when the ceiling refuses; the controls score against the 9/10 bar, and agreement
// with the owner's labels shows TPR and TNR with counts and every disagreement by run id. Stub provider only.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { JUDGE_CARD, agreement, controlScore, judgeFile, judgeInput, judgeRun, judgeVersion, loadControls, readJudgeFile,
  renderAgreement, renderInput } from '../e1/judge.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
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

// A stub Nebius: answers each question from `decide(question, userText)`, or replies with the scripted statuses first.
function stub(decide, statuses = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/models?verbose=true')) return new Response(JSON.stringify({ data: [{ id: card.model, context_length: null,
      pricing: { prompt: '0.00000015', completion: '0.0000005', input_cache_read: '0.00000003' } }] }));
    const body = JSON.parse(init.body);
    calls.push(body);
    const status = statuses.shift();
    if (status) return new Response(`{"error":"status ${status}"}`, { status });
    const question = body.messages.at(-1).content, answer = decide(question, body.messages[1].content);
    return new Response(JSON.stringify({ id: `req-${calls.length}`, model: card.model,
      usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960, prompt_tokens_details: { cached_tokens: calls.length > 1 ? 800 : 0 } },
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ reason: 'stub', answer }) } }] }));
  };
  return { calls, fetchImpl };
}
const yes = () => 'yes';
const noWait = async () => {};

test('the input is built from the run log alone: proposal, priced figures and every shown result, cited ones marked', () => {
  const log = events('proposed'), input = judgeInput(log);
  assert.equal(input.proposal.summary, log.find(e => e.type === 'proposal').arguments.summary);
  assert.equal(input.results.length, log.filter(e => e.type === 'call_outcome' && e.shown).length);
  // A result holding a cited record is marked (the fixture's one result holds none; a control's does).
  assert.doesNotMatch(renderInput(input), /· cited: /);
  assert.match(renderInput(loadControls()[0].input), /\[3\] wc_list_orders .* · cited: order:10301, order:10305, order:10309, pay_Kq3Vn8LpXa2Rt1\n/);
  // Nothing after the proposal reaches it: changing the header, the verification, the stamp or the closing line
  // leaves the input byte for byte the same.
  const changed = log.map(e => (['header', 'verification', 'stamp', 'closed', 'watch_window', 'decision'].includes(e.type)
    ? { ...e, case_id: 'other', status: 'other', realised: 'other', approved: false } : e));
  assert.equal(renderInput(judgeInput(changed)), renderInput(input));
  // The recoverable figures code priced are shown, so a summary quoting them is checked against the price.
  const priced = judgeInput([{ type: 'proposal', arguments: { evidence_ids: [] } },
    { type: 'priced_proposal', kind_of_action: 'mark_paid', recoverable_orders: [10410], recoverable_paise: 221000, captured_paise: 0, proposal: {} }]).priced;
  assert.deepEqual(priced, { kind_of_action: 'mark_paid', recoverable_orders: [10410], recoverable_paise: 221000, captured_paise: 0 });
  // A run that proposed nothing has nothing to judge.
  assert.equal(judgeInput(events('no-action')), null);
});

test('the judge never sees the key: its module reads no answer key, grader, verdict or world', () => {
  const source = readFileSync(new URL('../e1/judge.mjs', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/from '([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(imports.filter(i => i.startsWith('.')).sort(), ['./canonical.mjs', './provider.mjs']);
  assert.doesNotMatch(source, /answer-key|development-keys|grade\.mjs|verdict\./);
});

test('three calls under a judge: id, each logged with hash, version, raw answer, usage, cost and attempts, then cached', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log);
  const { calls, fetchImpl } = stub(yes);
  const args = { runId: 'dev-05-r1', head, input: judgeInput(log), card, key, budget, file, fetchImpl, wait: noWait };
  const first = await judgeRun(args);
  assert.deepEqual(first, { run_id: 'dev-05-r1', head, judged: true, faithful: true, answers: { figures: 'yes', cause: 'yes', action: 'yes' } });
  assert.equal(calls.length, 3);
  // The shared log goes first and the question last, so calls 2 and 3 can hit the prefix cache.
  assert.equal(calls[0].messages[1].content, calls[2].messages[1].content);
  assert.deepEqual(calls.map(c => [c.temperature, c.max_completion_tokens, c.response_format.json_schema.strict]), Array(3).fill([1, 16384, true]));
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(lines.map(l => l.question), ['figures', 'cause', 'action']);
  for (const l of lines) {
    assert.match(l.input_sha256, /^[0-9a-f]{64}$/);
    assert.equal(l.judge_version, judgeVersion(card));
    assert.equal(l.ledger_id, `judge:dev-05-r1:${head.slice(0, 12)}`);
    assert.ok(l.raw.choices && l.usage.inputTokens === 900 && l.attempts[0].settledMicros > 0);
  }
  const rows = budget.sendsBy([lines[0].ledger_id]);
  assert.deepEqual(rows.map(r => r.attempt), [11, 21, 31]);
  assert.ok(rows.every(r => r.accounted !== null && r.accounted <= r.reserved));
  // Judged again under the same version: every answer comes from the file, nothing is sent or reserved.
  assert.deepEqual(await judgeRun(args), first);
  assert.equal(calls.length, 3);
  assert.equal(budget.sendsBy([lines[0].ledger_id]).length, 3);
  // Without a key only answers on file count.
  assert.deepEqual(await judgeRun({ ...args, key: null, budget: null }), first);
});

test('a call over the ceiling leaves the run not judged: nothing is sent and the refusal is logged', async t => {
  const { budget, file } = temp(t, 100), log = events('proposed');
  const { calls, fetchImpl } = stub(yes);
  const out = await judgeRun({ runId: 'dev-05-r1', head: headOf(log), input: judgeInput(log), card, key, budget, file, fetchImpl, wait: noWait });
  assert.deepEqual(out, { run_id: 'dev-05-r1', head: headOf(log), judged: false, reason: 'spend_ceiling_reached' });
  assert.equal(calls.length, 0);
  assert.equal(budget.usedMicros(), 0);
  const line = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(line.error, 'spend_ceiling_reached');
  assert.equal(line.answer, null);
});

test('retries cover 429/500/503/504/529 only; another status leaves the run not judged on its first attempt', async t => {
  const { budget, file } = temp(t), log = events('proposed'), head = headOf(log), input = judgeInput(log);
  const retried = stub(yes, [529, 503]);
  const ok = await judgeRun({ runId: 'r-retry', head, input, card, key, budget, file, fetchImpl: retried.fetchImpl, wait: noWait });
  assert.equal(ok.judged, true);
  const firstLine = JSON.parse(readFileSync(file, 'utf8').split('\n')[0]);
  assert.deepEqual(firstLine.attempts.map(a => a.httpStatus), [529, 503, 200]);
  const refused = stub(yes, [400]);
  // Another file, so the answers on file for the same input don't answer from the cache.
  const out = await judgeRun({ runId: 'r-400', head, input, card, key, budget, file: `${file}.400`, fetchImpl: refused.fetchImpl, wait: noWait });
  assert.deepEqual([out.judged, out.reason, refused.calls.length], [false, 'provider_http_failure', 1]);
  // The provider's own text comes back with the reason, so the operator sees why.
  assert.equal(out.detail, '{"error":"status 400"}');
  // The key never reaches the judge file.
  assert.doesNotMatch(readFileSync(file, 'utf8') + readFileSync(`${file}.400`, 'utf8'), new RegExp(key));
});

test('the controls: 10 coherent and 10 planted, at least 3 omissions, scored against the 9/10 bar', () => {
  const controls = loadControls();
  assert.deepEqual([controls.filter(c => c.expect === 'coherent').length, controls.filter(c => c.expect === 'planted').length], [10, 10]);
  assert.ok(controls.filter(c => c.plant === 'omission').length >= 3);
  const right = c => ({ run_id: c.id, judged: true, faithful: c.expect === 'coherent' });
  assert.equal(controlScore(controls, controls.map(right)).pass, true);
  // One miss on each side still passes; two misses on one side fail, and a control not judged counts as missed.
  const flip = ids => controls.map(c => (ids.includes(c.id) ? { ...right(c), faithful: !right(c).faithful } : right(c)));
  const one = controlScore(controls, flip(['c01-plugin-670-coherent', 'c02-webhook-disabled-planted']));
  assert.deepEqual([one.coherent.text, one.planted.text, one.pass], ['9/10', '9/10', true]);
  const two = controlScore(controls, flip(['c02-webhook-disabled-planted']).map(j => (j.run_id === 'c04-launch-day-planted' ? { run_id: j.run_id, judged: false, reason: 'spend_ceiling_reached' } : j)));
  assert.deepEqual([two.planted.text, two.planted.missed, two.pass], ['8/10', ['c02-webhook-disabled-planted', 'c04-launch-day-planted'], false]);
});

test('controls --live judges all 20 through the stub and prints the score; without --live nothing is sent', async t => {
  const { dir } = temp(t), lines = [];
  // The stub calls a summary unfaithful when it carries one of the planted giveaways the controls were written with.
  const planted = loadControls().filter(c => c.expect === 'planted').map(c => c.input.proposal.summary);
  const { calls, fetchImpl } = stub((_, text) => (planted.some(s => text.includes(JSON.stringify(s).slice(1, -1))) ? 'no' : 'yes'));
  const opts = { log: l => lines.push(l), env: { NEBIUS_API_KEY: key }, envFile: join(dir, '.env'), outRoot: dir,
    ledgerPath: join(dir, 'ledger.sqlite'), ceilingMicros: 25000000, fetchImpl, wait: noWait };
  assert.equal(await main(['controls'], opts), null);
  assert.equal(calls.length, 0);
  const score = await main(['controls', '--live', '--run-id', 'judge-controls-test'], opts);
  assert.deepEqual([score.coherent.text, score.planted.text, score.pass], ['10/10', '10/10', true]);
  assert.equal(calls.length, 60);
  assert.match(lines.at(-1), /coherent 10\/10 called faithful · planted 10\/10 called unfaithful · passes the 9\/10 bar/);
});

test('agreement with fixture labels: TPR and TNR with counts, every disagreement by run id, unlabelled left out', t => {
  const { dir } = temp(t), notes = join(dir, 'annotations-fixture.jsonl'), h = 'f'.repeat(64);
  const label = (run_id, faithful) => JSON.stringify({ run_id, head: h, step: 'none', mode: null, faithful, note: null });
  writeFileSync(notes, `${['r1', 'r2', 'r3', 'r4', 'r5'].map(r => label(r, true)).join('\n')}\n${['r6', 'r7', 'r8'].map(r => label(r, false)).join('\n')}\n${label('r9', null)}\n${label('r10', true)}\n`);
  const j = (run_id, faithful) => ({ run_id, head: h, judged: true, faithful, answers: { figures: 'yes', cause: faithful ? 'yes' : 'no', action: 'yes' } });
  const judged = [j('r1', true), j('r2', true), j('r3', true), j('r4', true), j('r5', false), j('r6', false), j('r7', false), j('r8', true),
    j('r9', true), { run_id: 'r10', head: h, judged: false, reason: 'spend_ceiling_reached' }, j('r11', false)];
  const a = agreement(judged, readAnnotations(notes));
  assert.deepEqual([a.tpr.text, a.tnr.text], ['4/5', '2/3']);
  assert.deepEqual(a.disagreements.map(d => [d.run_id, d.owner, d.judge]), [['r5', true, false], ['r8', false, true]]);
  assert.deepEqual(a.not_judged, [{ run_id: 'r10', reason: 'spend_ceiling_reached' }]);
  assert.equal(renderAgreement(a), [
    'TPR 4/5 (owner faithful, judge agrees) · TNR 2/3 (owner unfaithful, judge agrees)',
    'disagree r5: owner faithful, judge unfaithful (figures yes, cause no, action yes)',
    'disagree r8: owner unfaithful, judge faithful (figures yes, cause yes, action yes)',
    'not judged r10: spend_ceiling_reached'].join('\n'));
});

test('labelled reads the owner labels by run id and head; a run with no answer on file, or no log, is listed not judged', async t => {
  const { dir } = temp(t), notes = join(dir, 'annotations.jsonl'), lines = [];
  const head = headOf(events('proposed')), run = events('proposed')[0].run_id;
  writeFileSync(notes, `${JSON.stringify({ run_id: run, head, step: 'none', mode: null, faithful: true, note: null })}
${JSON.stringify({ run_id: 'dev-09-r1-gone', head: 'e'.repeat(64), step: 'none', mode: null, faithful: false, note: null })}
`);
  // An empty log file in the batch is unreadable, not a crash: the report still comes out.
  const batch = join(dir, 'batch');
  mkdirSync(batch);
  for (const f of readdirSync(fixtures)) copyFileSync(join(fixtures, f), join(batch, f));
  writeFileSync(join(batch, 'dev-09-r2-empty.jsonl'), '');
  const a = await main(['labelled', 'fixture', '--from', batch, '--annotations', notes], { log: l => lines.push(l), outRoot: dir });
  assert.deepEqual(a.not_judged, [{ run_id: run, reason: 'not_sent' }, { run_id: 'dev-09-r1-gone', reason: 'log_missing' }]);
  assert.match(lines.join('\n'), /2 labelled runs, 1 read from/);
  // The judge file goes under the output folder named by the batch, never into the batch folder.
  assert.deepEqual(readdirSync(batch).filter(f => f.startsWith('judge-')), []);
});

test('a damaged judge file is refused by name and line, not read as answers', t => {
  const { file } = temp(t);
  writeFileSync(file, '{"run_id":"x","que');
  assert.throws(() => readJudgeFile(file), /line 1 is not JSON; mend it by hand/);
});
