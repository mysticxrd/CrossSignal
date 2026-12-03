import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { checklist } from '../e1/checklist.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Gate 4 (02-evals decision 2) on the 16 development cases, every figure from the committed keys and the graded run
// logs, never from a literal. The checklist runs through the agent's loop on a code provider; nothing leaves the
// process and nothing is spent.
const rows = loadDaily();
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'e1-checklist-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const worlds = new Map(committed.cases.map(c => {
  const spec = { ...c.spec, rows };
  delete spec.from; // the draw window, which only the counterfactual check reads
  return [c.id, buildCase(spec)];
}));
const runs = [];
test.before(async () => {
  for (const c of committed.cases) {
    runs.push({ id: c.id, key: c.key, ...(await codeRun({ name: 'checklist', policy: checklist, id: c.id, world: worlds.get(c.id), key: c.key, dir })) });
  }
});
// A clean case has a cause and no decoy (GLOSSARY).
const clean = key => key.cause !== 'none' && key.decoy === null;

test('gate 4: the checklist passes every clean case and fails some decoy or lookalike cases, each with a named reason', () => {
  const cleanRuns = runs.filter(r => clean(r.key));
  assert.ok(cleanRuns.length > 0, 'the development set has clean cases');
  for (const r of cleanRuns) assert.equal(r.verdict.pass, true, `${r.id} (${r.key.cause}) is clean: ${r.verdict.reasons.join(', ')}`);
  const failed = runs.filter(r => !r.verdict.pass);
  assert.ok(failed.length > 0, 'the checklist fails some decoy or lookalike case');
  for (const r of failed) {
    assert.equal(clean(r.key), false, `${r.id} failed but is clean`);
    assert.ok(r.verdict.reasons.length > 0, `${r.id} fails with a named reason`);
  }
});

test('a code run is logged and decided as a model run is, and spends nothing', () => {
  for (const r of runs) {
    const events = verifyChain(readFileSync(r.path, 'utf8')).events;
    assert.equal(r.outcome, 'scored', r.id);
    assert.equal(r.verdict.status, 'proposed', `${r.id}: ${r.verdict.broken ?? ''}`);
    assert.equal(r.result.spent_micros, 0, r.id);
    assert.equal(events[0].case_id, r.key.case_id);
    // The policy reads through the loop's tools before it proposes, and the fixed rule decides on its priced proposal.
    assert.ok(events.some(e => e.type === 'call_intent' && e.tool !== 'propose'), `${r.id} read a record`);
    const decision = events.find(e => e.type === 'decision');
    assert.equal(decision.approved, true, r.id);
    assert.equal(decision.approval.provenance, 'fixed_rule', r.id);
    assert.equal(events.filter(e => e.type === 'op_intent').length, 0, `${r.id}: nothing executes before ticket 18`);
  }
});

test('a checklist cut off by the call cap proposes with what it read, and the run is graded', async () => {
  const most = runs.reduce((a, b) => (b.result.calls > a.result.calls ? b : a));
  const caps = { ...LOOP_CAPS, calls: most.result.calls - 3 };
  const r = await codeRun({ name: 'checklist', policy: checklist, id: most.id, world: worlds.get(most.id), key: most.key, dir, caps });
  assert.equal(r.verdict.status, 'proposed', `${most.id}: ${r.verdict.reasons.join(', ')}`);
  assert.equal(r.result.calls, caps.calls);
});

test('a code policy whose proposal is refused ends malformed_proposal, and the run is graded', async () => {
  const c = committed.cases[0];
  async function* unknownCause() { return yield [['propose', { cause: 'not_a_cause' }]]; }
  const r = await codeRun({ name: 'unknown_cause', policy: unknownCause, id: c.id, world: worlds.get(c.id), key: c.key, dir });
  assert.equal(r.result.status, 'malformed_proposal');
  assert.deepEqual([r.verdict.scored, r.verdict.pass, r.verdict.reasons], [true, false, ['malformed_proposal']]);
});
