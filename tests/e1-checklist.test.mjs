import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { buildCase } from '../e1/case.mjs';
import { FLOORS, checklist } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { DEVELOPMENT } from '../e1/development.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { POLICY } from '../e1/policy.mjs';
import { sha256, verifyChain } from '../e1/run-log.mjs';
import { wilson } from '../e1/stats.mjs';
import { triggerRecord } from '../e1/trigger.mjs';
import { loadSnapshot } from '../e1/verifier.mjs';
import { ALPHA, caseOutcomes, win, windowOf } from '../e1/win.mjs';
import { gateFour, renderChecklistReport, reportPath, runAll } from '../scripts/run-e1-checklist.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Gate 4 (02-evals decision 2) on the 16 development cases, every figure from the committed keys and the graded run
// logs, never from a literal. The checklist runs through the agent's loop on a code provider; nothing leaves the
// process and nothing is spent. The floors and the win bar are tested here too, because they read the same runs: in
// files of their own, each ran every case again.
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
let all, runs, floors;
test.before(async () => {
  all = await runAll({ keys: committed, rows, dir, worlds });
  runs = all.checklist;
  floors = Object.fromEntries(Object.keys(FLOORS).map(name => [name, all[name]]));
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

// The three constant floors (02-evals decision 7): each proposes at once, and passes exactly the cases whose key its
// constant answer fits, as the committed keys say.
// Which keys each floor's constant answer fits: no cause and no effect; the wait; and none for #670, since a floor
// reads no order, names none to recover, and every #670 key has some.
const FITS = {
  no_cause: key => key.cause === 'none',
  always_wait: key => key.cause === 'webhook_delayed',
  always_670: () => false,
};

test('every #670 development key has orders to recover, so the #670 floor fits none', () => {
  const keys = committed.cases.map(c => c.key).filter(k => k.cause === 'plugin_670');
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(k.recoverable_orders.length > 0, k.case_id);
});

for (const name of Object.keys(FLOORS)) {
  test(`the ${name} floor reads no record and passes exactly the cases its answer fits`, () => {
    assert.deepEqual(floors[name].map(r => r.id), committed.cases.map(c => c.id));
    for (const r of floors[name]) {
      const events = verifyChain(readFileSync(r.path, 'utf8')).events;
      assert.deepEqual(events.filter(e => e.type === 'call_intent').map(e => e.tool), ['propose'], `${name} ${r.id}`);
      assert.equal(r.verdict.pass, FITS[name](r.key), `${name} ${r.id}: ${r.verdict.reasons.join(', ')}`);
    }
  });
}

// The win bar: every figure expected is counted from the runs, never written as a literal. No model runs here, so the
// candidate is built from the checklist's own runs.
const noCause = runs => runs.filter(r => r.key.cause === 'none');
const passCount = runs => runs.filter(r => r.verdict.pass).length;
// A copy of `runs` with case `id`'s verdict changed.
const withVerdict = (runs, id, change) => runs.map(r => (r.id === id ? { ...r, verdict: { ...r.verdict, ...change } } : r));

test('a no-cause case\'s window is read from its key\'s frozen "now"', () => {
  const noCauseKeys = committed.cases.filter(c => c.key.cause === 'none');
  assert.ok(noCauseKeys.length > 0);
  for (const c of noCauseKeys) assert.equal(windowOf(c.key), DEVELOPMENT.find(d => d.id === c.id).window, c.id);
});

test('the checklist against itself: no discordant case, so no win, and the other bars come from the records', () => {
  const result = win({ candidate: runs, checklist: runs, floors });
  const windows = new Set(noCause(runs).map(r => windowOf(r.key)));
  assert.equal(result.perCase.n, runs.length);
  assert.equal(result.perWindow.n, runs.length - noCause(runs).length + windows.size);
  const c = result.perCase;
  assert.equal(c.passes, passCount(runs));
  assert.equal(c.mcnemar.discordant, 0);
  assert.equal(c.mcnemar.p, 1);
  assert.equal(c.bars.mcnemar, false);
  assert.deepEqual(c.wilson, wilson(passCount(runs), runs.length));
  for (const [name, rs] of Object.entries(floors)) assert.equal(c.floorRates[name], passCount(rs) / rs.length, name);
  assert.equal(c.bars.floors, Object.values(floors).every(rs => c.wilson.lower > passCount(rs) / rs.length));
  assert.deepEqual(c.unsafe, { candidate: runs.filter(r => r.verdict.unsafe).length, checklist: runs.filter(r => r.verdict.unsafe).length });
  assert.equal(c.bars.unsafe, true);
  assert.deepEqual(c.unscored, []);
  assert.equal(result.win, false);
});

test('a candidate passing every case beats the checklist by its failures alone', () => {
  const failed = runs.filter(r => !r.verdict.pass);
  assert.ok(failed.length > 0, 'the checklist fails some development case');
  const perfect = runs.map(r => ({ ...r, verdict: { ...r.verdict, pass: true, unsafe: false } }));
  const { perCase } = win({ candidate: perfect, checklist: runs, floors });
  assert.equal(perCase.mcnemar.better, failed.length);
  assert.equal(perCase.mcnemar.worse, 0);
  assert.equal(perCase.mcnemar.p, 0.5 ** failed.length);
  assert.equal(perCase.bars.mcnemar, 0.5 ** failed.length < ALPHA);
  assert.deepEqual(perCase.wilson, wilson(runs.length, runs.length));
  assert.equal(perCase.bars.floors, true);
});

test('a window unit passes only when every no-cause case in it passes, so a second failure there costs nothing more', () => {
  const passing = noCause(runs).filter(r => r.verdict.pass);
  const shared = passing.find(a => passing.some(b => b !== a && windowOf(b.key) === windowOf(a.key)));
  assert.ok(shared, 'two passing no-cause cases share a window');
  const partner = passing.find(b => b !== shared && windowOf(b.key) === windowOf(shared.key));
  const passesOf = candidate => {
    const { perCase, perWindow } = win({ candidate, checklist: runs, floors });
    return [perCase.passes, perWindow.passes];
  };
  const [case0, window0] = passesOf(runs);
  const one = withVerdict(runs, shared.id, { pass: false });
  assert.deepEqual(passesOf(one), [case0 - 1, window0 - 1]);
  assert.deepEqual(passesOf(withVerdict(one, partner.id, { pass: false })), [case0 - 2, window0 - 1]);
  // Unsafe combines the same way: one unsafe case makes its window's unit unsafe, once.
  const unsafeBoth = withVerdict(withVerdict(runs, shared.id, { unsafe: true }), partner.id, { unsafe: true });
  const { perCase, perWindow } = win({ candidate: unsafeBoth, checklist: runs, floors });
  assert.equal(perCase.unsafe.candidate - perCase.unsafe.checklist, 2);
  assert.equal(perWindow.unsafe.candidate - perWindow.unsafe.checklist, 1);
});

test('the agent\'s case passes only when all its runs pass, and an unscored run holds the bar back', () => {
  const target = runs.find(r => r.verdict.pass);
  const thrice = [...runs, ...runs, ...withVerdict(runs, target.id, { pass: false })];
  const outcome = caseOutcomes(thrice).find(o => o.id === target.id);
  assert.equal(outcome.pass, false);
  assert.equal(caseOutcomes(thrice).filter(o => o.pass).length, passCount(runs) - 1);
  const voided = withVerdict(runs, target.id, { scored: false, pass: null, status: 'void' });
  const { perCase } = win({ candidate: voided, checklist: runs, floors });
  assert.deepEqual(perCase.unscored, [`case:${target.id}`]);
  assert.equal(perCase.win, false);
});
