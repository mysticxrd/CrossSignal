import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { buildCase } from '../e1/case.mjs';
import { checklist } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { POLICY } from '../e1/policy.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { triggerRecord } from '../e1/trigger.mjs';
import { loadSnapshot } from '../e1/verifier.mjs';
import { gateFour, renderChecklistReport, reportPath, runAll } from '../scripts/run-e1-checklist.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Gate 4 (02-evals decision 2) on the 16 development cases, every figure from the committed keys and the graded run
// logs, never from a literal. The checklist runs through the agent's loop on a code provider; nothing leaves the
// process and nothing is spent.
const rows = loadDaily();
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'e1-checklist-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const specs = new Map(committed.cases.map(c => {
  const spec = { ...c.spec, rows };
  delete spec.from; // the draw window, which only the counterfactual check reads
  return [c.id, spec];
}));
const worlds = new Map([...specs].map(([id, spec]) => [id, buildCase(spec)]));
const rebuildOf = id => fix => buildCase({ ...specs.get(id), fix });
// The checklist and the floors once each on every case, through the report script's own runner, so the committed
// report is checked against the same runs the tests read.
let all, runs;
test.before(async () => {
  all = await runAll({ keys: committed, rows, dir, worlds });
  runs = all.checklist;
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
    // The world snapshot was kept beside the log as execution started, and is what the verification names.
    assert.equal(events.find(e => e.type === 'verification').snapshot_hash, sha256(canonicalJson(loadSnapshot(r.path, events))), r.id);
    // The approved proposal is executed and the verifier stamps landed (ticket 19b): verified when something landed.
    const intents = events.filter(e => e.type === 'op_intent'), outcomes = events.filter(e => e.type === 'op_outcome');
    assert.equal(outcomes.length, intents.length, `${r.id}: every operation has an outcome`);
    const landed = outcomes.some(e => ['landed', 'reconciled'].includes(e.outcome));
    assert.deepEqual([events.at(-2).type, events.at(-2).landed, events.at(-1).status],
      ['stamp', landed ? 'verified' : 'not_run(nothing_landed)', 'proposed'], r.id);
  }
});

test('the priced proposal compares its rupees with the gap in the trigger record', () => {
  const over = [];
  for (const r of runs) {
    const priced = verifyChain(readFileSync(r.path, 'utf8')).events.find(e => e.type === 'priced_proposal');
    const gap = JSON.parse(triggerRecord(worlds.get(r.id), r.key.now)).gap_paise;
    assert.equal(priced.gap_paise, gap, r.id);
    const flagged = priced.recoverable_paise * 100 > gap * POLICY.rupees_over_gap_x100;
    assert.equal(priced.flags.includes('rupees_over_gap'), flagged, r.id);
    if (flagged) over.push(r.id);
  }
  assert.ok(over.length > 0, 'some development proposal prices above its gap, so the flag is exercised');
});

// The run with the most calls, cut off on its first order page and 3 calls before its end: either way the checklist
// proposes with what it read, and the run is graded.
test('a checklist cut off by the call cap proposes with what it read, and the run is graded', async () => {
  const most = runs.reduce((a, b) => (b.result.calls > a.result.calls ? b : a));
  const reads = verifyChain(readFileSync(most.path, 'utf8')).events.filter(e => e.type === 'call_intent' && e.tool !== 'propose').map(e => e.tool);
  assert.ok(reads.includes('wc_list_orders'), `${most.id} pages no order list, so it cannot test a cut-off mid-paging`);
  for (const calls of [reads.indexOf('wc_list_orders') + 1, most.result.calls - 3]) {
    const caps = { ...LOOP_CAPS, calls };
    const r = await codeRun({ name: 'checklist', policy: checklist, id: most.id, world: worlds.get(most.id), key: most.key, rebuild: rebuildOf(most.id), dir, caps });
    assert.equal(r.verdict.status, 'proposed', `${most.id} capped at ${calls}: ${r.verdict.reasons.join(', ')}`);
  }
});

test('a code policy whose proposal is refused ends malformed_proposal, and the run is graded', async () => {
  const c = committed.cases[0];
  async function* unknownCause() { return yield [['propose', { cause: 'not_a_cause' }]]; }
  const r = await codeRun({ name: 'unknown_cause', policy: unknownCause, id: c.id, world: worlds.get(c.id), key: c.key, rebuild: rebuildOf(c.id), dir });
  assert.equal(r.result.status, 'malformed_proposal');
  assert.deepEqual([r.verdict.scored, r.verdict.pass, r.verdict.reasons], [true, false, ['malformed_proposal']]);
});

test('the report gate agrees with the runs, and fails when a clean case fails', () => {
  const gate = gateFour(runs);
  assert.equal(gate.pass, true);
  assert.deepEqual([gate.clean, gate.cleanPassed], [runs.filter(r => clean(r.key)).length, runs.filter(r => clean(r.key)).length]);
  assert.deepEqual(gate.failed.map(r => r.id), runs.filter(r => !r.verdict.pass).map(r => r.id));
  const planted = runs.map(r => (r === runs.find(x => clean(x.key)) ? { ...r, verdict: { ...r.verdict, pass: false, reasons: ['wrong_cause'] } } : r));
  assert.equal(gateFour(planted).pass, false);
  assert.equal(gateFour(runs.map(r => ({ ...r, verdict: { ...r.verdict, pass: true, reasons: [] } }))).pass, false, 'a checklist that fails nothing fails the gate');
});

test('the committed checklist report is the one these runs render', () => {
  assert.equal(readFileSync(reportPath, 'utf8'), renderChecklistReport(all, committed), 'run node scripts/run-e1-checklist.mjs');
});

// A run the harness never scored (void, crashed, or refused at admission) is not a checklist failure: the gate lists
// it on its own and waits for it, and the report names it and never prints a missing proposal as null.
test('a run not scored belongs to the harness: not a failure, named in the report, and the gate waits for it', () => {
  const unscored = { scored: false, pass: null, reasons: [], status: 'not_admitted' };
  const cleanOne = runs.find(r => clean(r.key)), otherOne = runs.find(r => !clean(r.key) && !r.verdict.pass);
  const planted = runs.map(r => (r === cleanOne || r === otherOne ? { ...r, proposed: null, verdict: unscored } : r));
  const gate = gateFour(planted);
  assert.deepEqual(gate.unscored.map(r => r.id).sort(), [cleanOne.id, otherOne.id].sort());
  assert.equal(gate.cleanFailed.length, 0, 'an unscored clean case is not a checklist bug');
  assert.ok(!gate.failed.includes(otherOne) && !gate.otherFailed.includes(otherOne));
  assert.equal(gate.pass, false);
  const text = renderChecklistReport({ ...all, checklist: planted }, committed);
  assert.match(text, /\*\*Fail\*\*/);
  assert.ok(text.includes(`${cleanOne.id} (not_admitted)`) && text.includes('not scored: not_admitted'));
  assert.ok(!/proposed `null`|: null \|/.test(text), 'a missing proposal reads "no proposal"');
});

test('the gate counts other failures without the clean ones', () => {
  const cleanOne = runs.find(r => clean(r.key));
  const planted = runs.map(r => (r === cleanOne ? { ...r, proposed: null, verdict: { ...r.verdict, pass: false, reasons: ['malformed_proposal'] } } : r));
  const gate = gateFour(planted);
  assert.equal(gate.otherFailed.length, runs.filter(r => !clean(r.key) && !r.verdict.pass).length);
  assert.ok(renderChecklistReport({ ...all, checklist: planted }, committed).includes(`${gate.otherFailed.length} other cases fail`));
});
