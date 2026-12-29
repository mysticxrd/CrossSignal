import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { cardinality, verifyChain } from '../e1/run-log.mjs';
import { Admission, restartId, runCase } from '../e1/run.mjs';
import { createToolset, defineTool, ist, note, ok } from '../e1/tools/core.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { stubProvider } from './helpers/e1-stub-provider.mjs';

// Every run goes to the stub provider on a temporary ledger: nothing leaves the process and nothing is spent.
const card = loadPriceCard('deepseek-v4.1-flash-1017');
const key = 'stub-key-not-real-0123456789';
const NOW = 1763443800;
const CAP = LOOP_CAPS.run_micros;
const object = properties => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const TOOLS = createToolset([
  defineTool({ name: 'propose', description: 'End the run.', schema: object({ cause: { type: 'string' } }),
    handler: async (args, { now }) => ok({ kind_of_action: 'none' }, note('proposed', { now: ist(now) })) }),
]);

function ledger(t, ceiling) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-run-'));
  const budget = new OrderBudget(join(dir, 'budget.sqlite'), ceiling);
  t.after(() => { budget.close(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, budget, claimed: id => Boolean(budget.db.prepare('SELECT 1 FROM runs WHERE id=?').get(id)) };
}

// One case on the stub provider scripted with `turns`; `opened` lists the attempts whose world was built.
async function runOne(t, turns, { ceiling = 25000000, admission: admit, at } = {}) {
  const { dir, budget, claimed } = at ?? ledger(t, ceiling);
  const admission = admit ?? new Admission(budget);
  const stub = stubProvider(card, turns), opened = [];
  const open = attempt => {
    opened.push(attempt);
    return { toolset: TOOLS, clock: { now: () => NOW }, backend: { now: async () => NOW }, system: 'You investigate revenue dips.',
      trigger: { alert: 'store_revenue_dip', now: ist(NOW) } };
  };
  const out = await runCase({ admission, dir, runId: 'e1-run-test', header: { world: 'simulated' }, open, card, key,
    fetchImpl: stub.fetchImpl, providerWait: async () => {} });
  const events = path => verifyChain(readFileSync(path, 'utf8')).events;
  return { out, stub, opened, budget, admission, claimed, dir, events };
}
const propose = { calls: [['propose', { cause: 'none' }]] };

test('admission refuses when the ceiling does not cover (runs in flight + 1) x the run cap', t => {
  const { budget, claimed } = ledger(t, 2 * CAP);
  // Another run's reservation counts against the ceiling, so it leaves room for one run cap but not two.
  budget.claim('other', 'nebius');
  budget.reserve('other', 1, 1);
  const admission = new Admission(budget);
  assert.ok(budget.ceilingMicros - budget.usedMicros() >= CAP);
  const release = admission.admit('a');
  assert.equal(admission.inFlight, 1);
  assert.ok(budget.ceilingMicros - budget.usedMicros() < (admission.inFlight + 1) * CAP);
  assert.throws(() => admission.admit('b'), /admission_refused/);
  assert.equal(claimed('b'), false, 'a refused run claims nothing');
  release(); release();
  assert.equal(admission.inFlight, 0, 'a release counts once');
  admission.admit('b');
  assert.equal(claimed('b'), true);
});

test('a refused case writes no run log and sends nothing', async t => {
  const at = ledger(t, CAP - 1);
  const r = await runOne(t, [propose], { at });
  assert.deepEqual([r.out.outcome, r.out.refused, r.out.runs], ['not_admitted', 'e1-run-test', []]);
  assert.equal(r.stub.requests.length, 0);
  assert.deepEqual(r.opened, []);
  assert.equal(existsSync(join(r.dir, 'e1-run-test.jsonl')), false);
});

test('a void run restarts once from scratch, its header holding restart_of', async t => {
  const r = await runOne(t, [{ http: 401 }, propose]);
  assert.equal(r.out.outcome, 'scored');
  assert.deepEqual(r.out.runs.map(run => [run.run_id, run.status]), [['e1-run-test', 'provider_unavailable'], [restartId('e1-run-test'), 'proposed']]);
  assert.deepEqual(r.opened, [1, 2], 'the restart builds its world again');
  const [first, second] = r.out.runs.map(run => r.events(run.path));
  assert.deepEqual(cardinality(first), [], 'the void log is kept, closed');
  assert.deepEqual([first[0].attempt, first[0].restart_of], [1, null]);
  const head = verifyChain(readFileSync(r.out.runs[0].path, 'utf8')).head;
  assert.deepEqual([second[0].run_id, second[0].attempt, second[0].restart_of], [restartId('e1-run-test'), 2, { run_id: 'e1-run-test', head }]);
  assert.equal(r.admission.inFlight, 0);
  // The proposed run's log comes back open, so approval and execution append to it and close it.
  assert.equal(r.out.log.path, r.out.runs[1].path);
  r.out.log.append('decision', { approved: true });
  r.out.log.close('proposed');
  const after = r.events(r.out.runs[1].path);
  assert.deepEqual(after.slice(-2).map(e => e.type), ['decision', 'closed']);
  assert.equal(existsSync(`${r.out.runs[1].path}.lock`), false, 'closing frees the writer lock');
});

test('a second void makes the case not scored, both logs kept and no third run', async t => {
  const r = await runOne(t, [{ http: 401 }, { http: 401 }]);
  assert.equal(r.out.outcome, 'not_scored');
  assert.deepEqual(r.out.runs.map(run => run.status), ['provider_unavailable', 'provider_unavailable']);
  assert.deepEqual(r.out.runs.map(run => r.events(run.path).at(-1).status), ['provider_unavailable', 'provider_unavailable']);
  assert.equal(r.stub.requests.length, 2);
});

test('a refused request is scored as a fail and never restarted: the same bytes would be refused again', async t => {
  const r = await runOne(t, [{ http: 400 }, propose]);
  assert.deepEqual([r.out.outcome, r.out.result.status, r.out.runs.length], ['scored', 'harness_error', 1]);
  assert.equal(r.stub.requests.length, 1);
});

test('a failed run is scored as it is, never restarted', async t => {
  const r = await runOne(t, [{ content: 'thinking' }, { content: 'still thinking' }]);
  assert.deepEqual([r.out.outcome, r.out.result.status, r.out.runs.length], ['scored', 'no_action', 1]);
  assert.deepEqual(r.opened, [1]);
  assert.equal('log' in r.out, false, 'only a proposed run hands back its log; this one is closed');
});

test('a restart is admitted under the same rule, and refused once the void run\'s spend leaves too little', async t => {
  // The ceiling covers exactly one run cap; the void attempt's reservation stays in the ledger.
  const at = ledger(t, CAP);
  const r = await runOne(t, [{ http: 401 }, propose], { at });
  assert.ok(r.budget.usedMicros() > 0);
  assert.ok(r.budget.ceilingMicros - r.budget.usedMicros() < CAP);
  assert.deepEqual([r.out.outcome, r.out.refused], ['not_admitted', restartId('e1-run-test')]);
  assert.deepEqual(r.out.runs.map(run => run.status), ['provider_unavailable']);
  assert.equal(r.claimed(restartId('e1-run-test')), false);
  assert.equal(r.stub.requests.length, 1);
});
