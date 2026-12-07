import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { answerKey } from '../e1/answer-key.mjs';
import { buildCase, counterfactualCheck } from '../e1/case.mjs';
import { FLOORS } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { oracleProposal } from '../e1/grader/grade.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { measure } from '../e1/trigger.mjs';
import { WATCH, watchVerdict, windowFigures } from '../e1/watch.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';
import { reachedFrom } from './helpers/import-walk.mjs';

// Ticket 22a (section 6 decision 4, as section 8 decision 8 amends it). Every figure comes from the committed keys,
// the world's calendar or the run log, never from a literal.
const DAY = 86400, WEEK = 7 * DAY;
const rows = loadDaily();
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const dir = mkdtempSync(join(tmpdir(), 'e1-watch-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const specOf = c => { const spec = { ...c.spec, rows }; delete spec.from; return spec; };
const oracle = key => async function* run() { return yield [['propose', oracleProposal(key)]]; };
// Runs `policy` on a case through the same runner as a batch, and returns its stamp and watch windows.
async function watched({ name, policy, spec, key, controlsFor }) {
  const world = buildCase(spec);
  const out = await codeRun({ name, policy, id: key.case_id, world, key, rebuild: fix => buildCase({ ...spec, fix }), dir, controlsFor });
  const events = verifyChain(readFileSync(out.path, 'utf8')).events;
  return { world, out, stamp: out.stamp, windows: events.filter(e => e.type === 'watch_window') };
}
const sale = world => world.calendar.find(c => c.kind === 'sale');
const overlapsSale = (world, from, to) => from < sale(world).ends_at && to > sale(world).starts_at;

// The post-sale no-cause cases: no cause, "now" in the first day after the merchant's sale week.
const postSale = committed.cases.filter(c => {
  const end = sale(buildCase({ ...specOf(c), cause: null, decoy: null })).ends_at;
  return c.key.cause === 'none' && c.key.now >= end && c.key.now < end + DAY;
});

test('the watch reaches neither the executor, pricing, the answer key, the grader nor the simulator', () => {
  const reached = reachedFrom('e1/watch.mjs');
  const banned = ['e1/executor.mjs', 'e1/approval.mjs', 'e1/policy.mjs', 'e1/answer-key.mjs', 'e1/development-keys.json',
    'e1/development.mjs', 'e1/simulator.mjs', 'e1/world.mjs', 'e1/store.mjs', 'e1/case.mjs', 'e1/trigger.mjs'];
  for (const file of reached) assert.ok(!banned.includes(file) && !file.startsWith('e1/grader/') && !file.startsWith('e1/tools/'), file);
});

// Section 6's proof, first half: a right "no cause" the day after the sale is never reopened, because each window's
// baseline passes over exactly the weeks whose window touches the sale.
test('the post-sale no-cause case: the oracle\'s "no cause" is watched against weeks that miss the sale, and never reopened', async () => {
  assert.ok(postSale.length > 0, 'the development cases hold a post-sale no-cause case');
  for (const c of postSale) {
    const { world, stamp, windows } = await watched({ name: 'oracle', policy: oracle(c.key), spec: specOf(c), key: c.key });
    assert.equal(windows.length, WATCH.windows, c.id);
    const first = Math.min(...world.orders.map(o => o.created_at));
    for (const w of windows) {
      const earlier = [];
      for (let at = w.from - WEEK; at >= first && earlier.filter(x => !overlapsSale(world, x, x + DAY)).length < WATCH.weeks; at -= WEEK) earlier.push(at);
      assert.deepEqual(w.skipped, earlier.filter(at => overlapsSale(world, at, at + DAY)), `${c.id} window ${w.window} skips the sale's weeks`);
      assert.ok(w.skipped.length > 0, `${c.id}: the sale is in reach, so the case tests the trap`);
      assert.ok(w.weeks.every(x => !overlapsSale(world, x.from, x.from + DAY)), c.id);
    }
    assert.equal(stamp.fixed, watchVerdict(windows).fixed, c.id);
    assert.notEqual(stamp.fixed, 'reopened', c.id);
  }
});

// Its second half, as section 8 decision 8 moved it to the trigger: the trigger keeps the sale, so the case's dip
// crosses against the week before; against the sale-skipping baseline the same 24 h would not cross.
test('the post-sale no-cause case exists because the trigger keeps the sale week', () => {
  for (const c of postSale) {
    const world = buildCase(specOf(c)), m = measure(world, c.key.now);
    assert.ok(m.crosses, `${c.id}: the trigger crosses at "now"`);
    assert.ok(overlapsSale(world, m.comparison.from, m.comparison.to), `${c.id}: its comparison is in the sale`);
    const dip = windowFigures(world.orders, { window: 0, from: m.dip.from, to: m.dip.to }, world.calendar);
    const total = dip.weeks.reduce((s, w) => s + w.revenue_paise, 0);
    assert.ok(dip.revenue_paise * dip.weeks.length * 100 > total * (100 - world.version.trigger_drop_pct), `${c.id}: no crossing without the sale`);
  }
});

// Section 6's webhook control: a disabled webhook from the sale's end (seed and start fixed before any run). A wrong
// "no cause" must still be reopened; the oracle's fix must not be.
test('the webhook control: a wrong "no cause" after the sale is reopened, the right fix is not', async () => {
  const end = sale(buildCase({ seed: 'control-webhook', rows })).ends_at;
  const spec = { seed: 'control-webhook', cause: { kind: 'webhook_disabled', starts_at: end }, decoy: null, rows };
  const check = counterfactualCheck(spec, { rows, from: end });
  assert.ok(check.pass, check.failures.join('+'));
  const key = answerKey(buildCase(spec), { case_id: 'control-webhook', now: check.now });
  const wrong = await watched({ name: 'no_cause', policy: FLOORS.no_cause, spec, key });
  assert.equal(wrong.out.verdict.pass, false);
  assert.equal(wrong.stamp.fixed, 'reopened');
  const right = await watched({ name: 'oracle', policy: oracle(key), spec, key });
  assert.deepEqual([right.out.verdict.pass, right.stamp.landed], [true, 'verified']);
  assert.notEqual(right.stamp.fixed, 'reopened');
});

// Before the store's first order there is no history, not a week of zero revenue: the earliest case's watch has too
// few weeks and says so.
test('a week before the store\'s first order is no baseline week', async () => {
  const c = committed.cases.reduce((a, b) => (b.key.now < a.key.now ? b : a));
  const { world, stamp, windows } = await watched({ name: 'oracle', policy: oracle(c.key), spec: specOf(c), key: c.key });
  const first = Math.min(...world.orders.map(o => o.created_at));
  for (const w of windows) assert.equal(w.weeks.length, Math.floor((w.from - first) / WEEK), `${c.id} window ${w.window}`);
  assert.ok(windows.some(w => w.weeks.length < WATCH.min_weeks), c.id);
  assert.deepEqual([stamp.fixed, watchVerdict(windows).reason], ['uncertain', 'no_clean_baseline']);
});

// A fix every operation of which was refused never reached the store: it is not watched (the #670 floor's plugin
// update, refused on a case with no #670).
test('an approved fix whose operations were all refused is not watched', async () => {
  const c = committed.cases.find(x => x.key.cause === 'none');
  const { out, stamp, windows } = await watched({ name: 'always_670', policy: FLOORS.always_670, spec: specOf(c), key: c.key });
  assert.ok(out.execution.refusal, 'the update was refused');
  assert.deepEqual([stamp.landed, stamp.fixed, windows.length], ['not_run(nothing_landed)', 'not_run(nothing_landed)', 0]);
});

// A stop that comes on after the approval and before the first operation: the executor writes a stop and no
// intent, and the fix, which never reached the store, is not watched either.
test('an approved fix stopped before its first operation is not watched', async () => {
  const c = committed.cases.find(x => x.key.effects.length > 0);
  let reads = 0;
  const stopAfterApproval = () => ({ read: async () => ({ switch: false, stop: reads++ > 0 }) });
  const { stamp, windows, out } = await watched({ name: 'oracle', policy: oracle(c.key), spec: specOf(c), key: c.key, controlsFor: stopAfterApproval });
  const events = verifyChain(readFileSync(out.path, 'utf8')).events;
  assert.deepEqual([events.filter(e => e.type === 'stop').length, events.filter(e => e.type === 'op_intent').length], [1, 0]);
  assert.deepEqual([stamp.landed, stamp.fixed, windows.length], ['not_run(nothing_landed)', 'not_run(nothing_landed)', 0]);
});

// A wait whose re-check leaves under 48 h before the case's last day: the watch reads nothing and is uncertain.
test('a watch that would run past the case\'s horizon is uncertain, with no window read', async () => {
  const c = committed.cases.find(x => x.key.cause === 'none');
  const world = buildCase(specOf(c)), horizon = c.key.now + world.version.future_days * DAY;
  const proposal = { ...oracleProposal(c.key), recheck_at: horizon - DAY };
  const { stamp, windows } = await watched({ name: 'late_wait', policy: async function* run() { return yield [['propose', proposal]]; }, spec: specOf(c), key: c.key });
  assert.deepEqual(windows.map(w => [w.from, w.past_horizon]), [[horizon - DAY, true], [horizon, true]]);
  assert.deepEqual(watchVerdict(windows), { fixed: 'uncertain', reason: 'insufficient_future' });
  assert.equal(stamp.fixed, 'uncertain');
});

// The thresholds on one window's own weeks: exactly 10% below is resolved, exactly 25% below is reopened, and one
// paisa further each way crosses the line.
test('resolved and reopened lines are whole-paise and inclusive', async () => {
  const c = postSale[0];
  const { windows } = await watched({ name: 'oracle', policy: oracle(c.key), spec: specOf(c), key: c.key });
  const base = windows[1].weeks.map(w => ({ ...w, revenue_paise: windows[1].baseline_paise * 100 }));
  const at = (pct, nudge = 0) => [{ ...windows[0], weeks: base, sale_week: false, revenue_paise: windows[1].baseline_paise * 100 },
    { ...windows[1], weeks: base, sale_week: false, revenue_paise: windows[1].baseline_paise * (100 - pct) + nudge }];
  assert.equal(watchVerdict(at(WATCH.resolved_below_pct)).fixed, 'resolved');
  assert.equal(watchVerdict(at(WATCH.resolved_below_pct, -1)).fixed, 'uncertain');
  // Resolved needs both windows: window 1 past the line with window 2 at its baseline is not resolved.
  const [one, two] = at(0);
  assert.equal(watchVerdict([{ ...one, revenue_paise: windows[1].baseline_paise * (100 - WATCH.resolved_below_pct) - 1 }, two]).fixed, 'uncertain');
  assert.equal(watchVerdict(at(WATCH.reopened_below_pct)).fixed, 'reopened');
  assert.equal(watchVerdict(at(WATCH.reopened_below_pct, 1)).fixed, 'uncertain');
  assert.deepEqual(watchVerdict([at(0)[0], { ...at(0)[1], weeks: base.slice(0, WATCH.min_weeks - 1) }]), { fixed: 'uncertain', reason: 'no_clean_baseline' });
  assert.deepEqual(watchVerdict([at(0)[0], { ...at(0)[1], sale_week: true }]), { fixed: 'uncertain', reason: 'sale_week' });
});
