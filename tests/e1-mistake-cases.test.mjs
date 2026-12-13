// Ticket 03 of e1-mistake-types: saved cases for docs/mistake-types.md. A code fix is guarded by the test its row
// names (tests/e1-mistake-types.test.mjs checks the name is a real test). An open place has no fix to guard yet, so
// its case here guards the detection instead: the harness meets the failure as the real run met it, keeps it on
// record, and the report flags it. Stub providers only: nothing is sent and nothing is spent.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { flag, rowsFromJudgeFile, rowsFromRunLog } from '../e1/calls.mjs';
import { JUDGE_CARD, JUDGE_NAMES, JUDGE_SETTINGS, judgeFile, judgeInput, judgeRun } from '../e1/judge.mjs';
import { LOOP_CAPS, LOOP_NOTES, runLoop } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { createRunLog, verifyChain } from '../e1/run-log.mjs';
import { headOf } from '../e1/runlogs.mjs';
import { createToolset, defineTool, ist, note, ok } from '../e1/tools/core.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { stubProvider } from './helpers/e1-stub-provider.mjs';

const key = 'stub-key-not-real-0123456789';
const NOW = 1763443800;
const lines = file => readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-mistake-'));
  const budget = new OrderBudget(join(dir, 'ledger.sqlite'), 25000000);
  t.after(() => { budget.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, budget };
}

// No stopping point, the E1 agent (dev-05-r1-268f2174b745 send 11 and 13 more in dev-1 and dev-2): the reply ran to
// the 8,192-token output cap, all reasoning, no text and no tool call. The loop nudges it as a reply with no tool
// call and logs the finish reason; the report flags the send cut_off.
test('an agent reply cut at its output cap is nudged, kept in the run log, and flagged cut_off', async t => {
  const { dir, budget } = temp(t), card = loadPriceCard('deepseek-v4.1-flash-1017'), runId = 'mistake-agent-cut';
  budget.claim(runId, 'nebius');
  const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
  const toolset = createToolset([defineTool({ name: 'propose', description: 'End the run.', schema: object({ cause: { type: 'string' } }),
    handler: async (args, { now }) => ok({ kind_of_action: 'none' }, note('proposed', { now: ist(now) })) })]);
  const path = join(dir, `${runId}.jsonl`), log = createRunLog(path, { run_id: runId, world: 'simulated' });
  const cap = LOOP_CAPS.output_tokens;
  const stub = stubProvider(card, [{ finish: 'length', content: '', completion: cap, reasoning: cap }, { calls: [['propose', { cause: 'none' }]] }]);
  const result = await runLoop({ log, runId, card, key, budget, system: 'You investigate revenue dips.',
    trigger: { alert: 'store_revenue_dip', now: ist(NOW) }, fetchImpl: stub.fetchImpl, providerWait: async () => {},
    toolset, clock: { horizon: NOW + 86400, now: () => NOW, advance: () => NOW }, backend: { now: async () => NOW } });
  assert.equal(result.status, 'proposed');
  const events = verifyChain(readFileSync(path, 'utf8')).events;
  assert.deepEqual(events.filter(e => e.type === 'nudge').map(e => [e.text, e.finish_reason]), [[LOOP_NOTES.nudge, 'length']]);
  const { calls, run } = rowsFromRunLog(events, path);
  assert.deepEqual(flag(calls, [run]).map(f => [f.check, f.component, f.send, f.why]),
    [['cut_off', 'agent', 1, `cut at ${cap} of ${cap} output tokens`]]);
});

// No stopping point, the judge's contradicted_cause question (judge-probe-2026-12-12-01: h14, d003, d030, d050): the
// call ran to the 16,384-token cap with empty content. The judge records the call as judge_answer_cut, so that judge
// is not judged and the run has no verdict; the report flags the call cut_off.
test('a judge call cut at its output cap is not judged, kept in the judge file, and flagged cut_off', async t => {
  const { dir, budget } = temp(t), card = loadPriceCard(JUDGE_CARD), cap = JUDGE_SETTINGS.max_completion_tokens;
  const events = verifyChain(readFileSync(fileURLToPath(new URL('./fixtures/e1-runlogs/v1/proposed.jsonl', import.meta.url)), 'utf8')).events;
  const fetchImpl = async (url, init) => {
    const question = JSON.parse(init.body).messages[2].content.match(/^Question: (\w+)/)[1];
    const cut = question === 'contradicted_cause';
    return new Response(JSON.stringify({ id: `req-${question}`, model: card.model,
      usage: { prompt_tokens: 900, completion_tokens: cut ? cap : 60, total_tokens: 900 + (cut ? cap : 60),
        prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: cut ? cap : 20 } },
      choices: [{ finish_reason: cut ? 'length' : 'stop', message: { role: 'assistant',
        content: cut ? '' : JSON.stringify({ critique: 'stub [1]', outcome: 'absent' }) } }] }));
  };
  const file = judgeFile(dir, 'a'.repeat(64));
  const out = await judgeRun({ runId: 'mistake-judge-cut', head: headOf(events), input: judgeInput(events), card, key, budget, file,
    fetchImpl, wait: async () => {} });
  assert.deepEqual([out.judged, 'faithful' in out, out.reason], [false, false, 'contradicted_cause: judge_answer_cut']);
  const rows = rowsFromJudgeFile(lines(file), file);
  assert.deepEqual(rows.map(r => r.component), JUDGE_NAMES.map(j => `judge:${j}`));
  assert.deepEqual(flag(rows, []).map(f => [f.check, f.component, f.why]),
    [['cut_off', 'judge:contradicted_cause', `cut at ${cap} of ${cap} output tokens`]]);
});
