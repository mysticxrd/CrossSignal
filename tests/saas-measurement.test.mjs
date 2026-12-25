import test from 'node:test';
import assert from 'node:assert/strict';
import { POLICY, measure, snapshotOf, measurementPlan, assessOutcome, addMinutes } from '../db/cases/measurement.mjs';
import { createWorld, captureWorld, initialWindows, advanceWorld, applyRollback } from '../db/cases/world.mjs';
const snapshot = world => snapshotOf('case-test', captureWorld(world), initialWindows, world.observations);

test('conversion joins first payment to activation, counts intents once, and detects a scoped drop', () => {
  const world = createWorld('incident'), state = snapshot(world);
  assert.equal(state.signal.detected, true);
  assert.deepEqual([state.signal.baseline.intents, state.signal.baseline.successes, state.signal.incident.successes], [200, 160, 80]);
  const capture = captureWorld(world), window = { ...initialWindows[0], cohort: POLICY.cohorts[0] };
  capture.events.push(structuredClone(capture.events[0]));
  const paid = capture.events.find(e => e.kind === 'payment' && e.status === 'succeeded');
  capture.events.push({ ...paid, id: 'retry', paymentId: 'retry-payment' });
  assert.equal(measure(capture, window).conversionPercent, 80);
  // The earliest payment decides, so a successful retry after a failed first payment does not convert.
  const failed = capture.events.find(e => e.kind === 'payment' && e.status === 'failed' && e.cohort === window.cohort);
  const later = minutes => ({ occurredAt: addMinutes(failed.occurredAt, minutes), availableAt: addMinutes(failed.occurredAt, minutes + 1) });
  const retried = { ...failed, id: 'payment:retried', paymentId: 'pay:retried', status: 'succeeded', ...later(1) };
  capture.events.push(retried, { ...retried, id: 'subscription:retried', kind: 'subscription', status: 'activated', ...later(2) });
  assert.equal(measure(capture, window).successes, 80);
  const activation = capture.events.find(e => e.kind === 'subscription'); activation.paymentId = 'wrong-payment';
  assert.equal(measure(capture, window).successes, 79);
  capture.events.push({ ...capture.events[0], eligible: false });
  assert.throws(() => measure(capture, window), /conflicting_duplicate/);
});

test('normal, missing coverage, maturity and availability remain distinct', () => {
  assert.equal(snapshot(createWorld('normal')).signal.detected, false);
  const world = createWorld('incomplete'); assert.equal(snapshot(world).signal.sufficient, false);
  const capture = captureWorld(createWorld('incident')), window = { ...initialWindows[0], cohort: POLICY.cohorts[0] };
  capture.asOf = addMinutes(window.end, 9);
  assert.equal(measure(capture, window).mature, false);
  capture.asOf = addMinutes(window.end, 15);
  capture.events.find(e => e.kind === 'subscription').availableAt = addMinutes(capture.asOf, 1);
  assert.equal(measure(capture, window).successes, 79);
  capture.coverage = []; assert.equal(measure(capture, window).conversionPercent, null);
});

test('windows that share one check of the capture count the same and refuse an invalid event wherever it sits', () => {
  const capture = captureWorld(createWorld('normal')), positions = initialWindows.flatMap(w => POLICY.cohorts.map(cohort => ({ ...w, cohort })));
  const copies = n => ({ ...capture, events: Array.from({ length: n }, (_, copy) => capture.events.map(e =>
    ({ ...e, id: `${copy}:${e.id}`, intentId: `${copy}:${e.intentId}` }))).flat() });
  for (const n of [1, 0, 10]) {
    const sized = copies(n), { evidence } = snapshotOf('case-test', sized, initialWindows, []);
    assert.deepEqual(evidence.map(r => [r.intents, r.successes, r.conversionPercent]), positions.map(() => [100 * n, 80 * n, n ? 80 : null]));
    if (n === 1) for (const [i, { id, kind, period, ...row }] of evidence.entries()) assert.deepEqual(row, measure(sized, positions[i]), `${id} ${kind} ${period}`);
  }
  const incident = createWorld('incident'), decided = snapshot(incident), plan = measurementPlan(decided);
  for (const position of positions) {
    const changed = structuredClone(capture), take = () => snapshotOf('case-test', changed, initialWindows, []);
    take(); // An earlier good check of this very capture must not hide the change below.
    changed.events.find(e => e.kind === 'intent' && e.cohort === position.cohort && e.occurredAt === position.start).eligible = false;
    assert.throws(take, /^TypeError: invalid_purchase_intent$/);
    assert.throws(() => measure(changed, positions[0]), /^TypeError: invalid_purchase_intent$/);
    assert.throws(() => assessOutcome(changed, plan, decided, incident.clock), /^TypeError: invalid_purchase_intent$/);
    assert.throws(() => measure(changed, { ...position, end: position.start }), /^TypeError: invalid_window$/);
  }
});

test('fixed follow-up plan distinguishes recovery, partial improvement, failure and no-action recovery', () => {
  for (const [scenario, expected, direction] of [['incident', 'criterion_met', 'improved'], ['partial', 'criterion_not_met', 'improved'],
    ['ineffective', 'criterion_not_met', 'unchanged'], ['spontaneous', 'criterion_met', 'improved']]) {
    let world = createWorld(scenario); const decided = snapshot(world), plan = measurementPlan(decided), anchor = world.clock;
    if (scenario !== 'spontaneous') world = applyRollback(world, { service: 'billing', from: 'billing-v2', to: 'billing-v1' });
    world = advanceWorld(world, anchor, 1);
    const outcome = assessOutcome(captureWorld(world), plan, decided, anchor);
    assert.equal(outcome.state, expected); assert.equal(outcome.direction, direction); assert.equal(outcome.causalClaim, false);
  }
});

test('delayed data reassesses the original interval; later regression is a separate interval', () => {
  let world = createWorld('incident'); const decided = snapshot(world), plan = measurementPlan(decided), anchor = world.clock;
  world.scenario = 'incomplete'; world = applyRollback(world, { service: 'billing', from: 'billing-v2', to: 'billing-v1' });
  world = advanceWorld(world, anchor, 1);
  const first = assessOutcome(captureWorld(world), plan, decided, anchor); assert.equal(first.state, 'inconclusive');
  world = advanceWorld(world, anchor, 2);
  const second = assessOutcome(captureWorld(world), plan, decided, anchor); assert.equal(second.state, 'criterion_met');
  assert.equal(first.end, second.end); assert.equal(first.planHash, second.planHash);
  world = advanceWorld(world, anchor, 3);
  assert.equal(assessOutcome(captureWorld(world), plan, decided, anchor, addMinutes(anchor, 30)).state, 'criterion_not_met');
});

test('the plan is fixed by the decision snapshot and needs a measured incident', () => {
  assert.throws(() => POLICY.cohorts.push('new-enterprise'), TypeError);
  // Missing incident coverage leaves no incident rate to recover from, so no plan is issued.
  const unmeasured = createWorld('incident');
  unmeasured.coverage = unmeasured.coverage.filter(c => c.source !== 'subscription' || c.from < initialWindows[2].start);
  assert.equal(snapshot(unmeasured).signal.baseline.sufficient, true);
  assert.throws(() => measurementPlan(snapshot(unmeasured)), /incident_not_detected/);
  assert.throws(() => measurementPlan(snapshot(createWorld('normal'))), /incident_not_detected/);
  const world = createWorld('ineffective'), decided = snapshot(world), plan = measurementPlan(decided), anchor = world.clock;
  const capture = captureWorld(advanceWorld(applyRollback(world, { service: 'billing', from: 'billing-v2', to: 'billing-v1' }), anchor, 1));
  assert.equal(assessOutcome(capture, plan, decided, anchor).state, 'criterion_not_met');
  assert.throws(() => assessOutcome(capture, { ...plan, targetPercent: 0 }, decided, anchor), /measurement_plan_mismatch/);
  const forged = { ...decided, signal: { ...decided.signal, incident: { ...decided.signal.incident, conversionPercent: 0 } } };
  assert.throws(() => assessOutcome(capture, plan, forged, anchor), /snapshot_hash_mismatch/);
});
