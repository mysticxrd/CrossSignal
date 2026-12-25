import { digest, requireThat as check } from '../benchmark/contracts.mjs';

// Synthetic demonstration parameters, frozen before any investigation. Not a real-world detector calibration.
export const POLICY = Object.freeze({ version: 'saas-conversion-v1', windowMinutes: 15, completionMinutes: 10,
  arrivalMinutes: 5, minimumIntents: 80, dropPoints: 20, controlTolerancePoints: 5, recoveryTolerancePoints: 5,
  cohorts: Object.freeze(['new-self-serve', 'new-assisted']), sources: Object.freeze(['intent', 'payment', 'subscription']) });
export const addMinutes = (time, minutes) => new Date(Date.parse(time) + minutes * 60000).toISOString();
export const rate = (successes, intents) => intents ? successes / intents * 100 : null;
export const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function uniqueEvents(events) {
  const rows = new Map();
  for (const event of events) {
    check(typeof event.id === 'string' && event.id.length > 0 && typeof event.intentId === 'string', 'invalid_event_identity');
    check(POLICY.sources.includes(event.kind) && POLICY.cohorts.includes(event.cohort), 'invalid_event_kind_or_cohort');
    check(iso(event.occurredAt) && iso(event.availableAt) && event.availableAt >= event.occurredAt, 'invalid_event_time');
    check(!rows.has(event.id) || digest(rows.get(event.id)) === digest(event), 'conflicting_duplicate_event');
    if (event.kind === 'intent') check(event.eligible === true && event.purchaseType === 'new_subscription', 'invalid_purchase_intent');
    else check(typeof event.paymentId === 'string' && ['succeeded', 'failed', 'activated'].includes(event.status)
      && (event.kind === 'subscription' ? event.status === 'activated' : event.status !== 'activated'), 'invalid_conversion_event');
    rows.set(event.id, event);
  }
  const intents = new Map();
  for (const event of rows.values()) if (event.kind === 'intent') {
    check(!intents.has(event.intentId), 'duplicate_intent_identity'); intents.set(event.intentId, event);
  }
  for (const event of rows.values()) if (event.kind !== 'intent') {
    const intent = intents.get(event.intentId);
    check(intent && event.cohort === intent.cohort && event.occurredAt >= intent.occurredAt, 'invalid_intent_relationship');
  }
  return [...rows.values()];
}

// Checks the whole capture, then groups what had arrived by `asOf`.
function arrivedEvents({ events, asOf }) {
  const arrived = uniqueEvents(events).filter(e => e.availableAt <= asOf);
  return { arrived, byIntent: Map.groupBy(arrived, e => e.intentId) };
}

// Shares one check of the capture between the windows of one snapshot or outcome. Private, and each caller makes its own and drops it
// on return, so a checked result can't outlive the events it was made from.
const measurer = capture => { let checked; return window => measureWindow(capture, window, () => (checked ??= arrivedEvents(capture))); };
export const measure = (capture, window) => measurer(capture)(window);

function measureWindow({ coverage, asOf }, { start, end, cohort }, checkedEvents) {
  check(iso(start) && iso(end) && iso(asOf) && start < end && POLICY.cohorts.includes(cohort), 'invalid_window');
  const completionEnd = addMinutes(end, POLICY.completionMinutes);
  const complete = asOf >= addMinutes(completionEnd, POLICY.arrivalMinutes) && POLICY.sources.every(source =>
    coverage.some(c => c.source === source && c.cohort === cohort && iso(c.from) && iso(c.through)
      && c.from <= start && c.through >= completionEnd && iso(c.availableAt) && c.availableAt <= asOf));
  const { arrived, byIntent } = checkedEvents();
  const intents = arrived.filter(e => e.kind === 'intent' && e.cohort === cohort && e.occurredAt >= start && e.occurredAt < end);
  let successes = 0;
  for (const intent of intents) {
    const deadline = addMinutes(intent.occurredAt, POLICY.completionMinutes);
    // The earliest payment decides, so a successful retry after a failed first payment is not a conversion.
    const own = byIntent.get(intent.intentId);
    const first = own.filter(e => e.kind === 'payment')
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id))[0];
    if (first?.status === 'succeeded' && first.occurredAt <= deadline && own.some(e => e.kind === 'subscription'
      && e.paymentId === first.paymentId && e.occurredAt >= first.occurredAt && e.occurredAt <= deadline)) successes++;
  }
  const mature = asOf >= addMinutes(completionEnd, POLICY.arrivalMinutes);
  const sufficient = complete && mature && intents.length >= POLICY.minimumIntents;
  return { start, end, cohort, intents: intents.length, successes, complete, mature, sufficient,
    conversionPercent: sufficient ? rate(successes, intents.length) : null,
    limitation: !mature ? 'Cohort has not matured' : !complete ? 'Source coverage is incomplete'
      : intents.length < POLICY.minimumIntents ? 'Too few eligible purchase intents' : null };
}

export function snapshotOf(caseId, capture, windows, observations) {
  const measureOne = measurer(capture);
  const metrics = windows.flatMap(window => POLICY.cohorts.map(cohort => {
    const value = measureOne({ ...window, cohort });
    return { id: `${caseId}:metric:${window.start}:${cohort}`, kind: 'conversion', period: window.period, ...value };
  }));
  const aggregate = (period, cohort) => {
    const rows = metrics.filter(r => r.period === period && r.cohort === cohort);
    const sufficient = rows.length === 2 && rows.every(r => r.sufficient);
    const intents = rows.reduce((n, r) => n + r.intents, 0), successes = rows.reduce((n, r) => n + r.successes, 0);
    return { intents, successes, sufficient, conversionPercent: sufficient ? rate(successes, intents) : null };
  };
  const affected = POLICY.cohorts[0], control = POLICY.cohorts[1];
  const baseline = aggregate('baseline', affected), incident = aggregate('incident', affected);
  const controlBaseline = aggregate('baseline', control), controlIncident = aggregate('incident', control);
  const sufficient = [baseline, incident, controlBaseline, controlIncident].every(m => m.sufficient);
  const dropPoints = sufficient ? baseline.conversionPercent - incident.conversionPercent : null;
  const detected = sufficient && dropPoints >= POLICY.dropPoints
    && Math.abs(controlBaseline.conversionPercent - controlIncident.conversionPercent) <= POLICY.controlTolerancePoints;
  const evidence = [...metrics, ...observations.filter(e => e.availableAt <= capture.asOf).map(e => ({ ...e, id: `${caseId}:${e.id}` }))];
  check(new Set(evidence.map(e => e.id)).size === evidence.length, 'duplicate_evidence_id');
  const body = { version: POLICY.version, caseId, asOf: capture.asOf, policyHash: digest(POLICY), evidence,
    signal: { detected, sufficient, affected, baseline, incident, controlBaseline, controlIncident, dropPoints } };
  return { ...body, hash: digest(body) };
}

// No alarm is not the same as stable: a smaller drop, or both cohorts moving together, fires no alarm and still isn't "no incident".
export const isStable = ({ sufficient, dropPoints, controlBaseline, controlIncident }) => sufficient
  && Math.abs(dropPoints) <= POLICY.controlTolerancePoints
  && Math.abs(controlBaseline.conversionPercent - controlIncident.conversionPercent) <= POLICY.controlTolerancePoints;

// Stable conversion is not the same as nothing wrong. A measured failure refuses the claim. Customer text and the model's opinion can't:
// code can't tell a complaint from an injection, and the model can repeat one. They only make the person say why, on the record.
// Computed on every read and command from rows already hashed in the snapshot, so no snapshot or policy hash changes.
export function noIncidentGate({ status, anchor, decision, snapshot, finding }) {
  const refusedBy = snapshot.evidence.filter(e => e.kind === 'health' && e.failures !== 0).map(({ id, service, failures }) => ({ id, service, failures }));
  const acknowledge = [...snapshot.evidence.filter(e => e.kind === 'support').map(e => e.id),
    ...(finding?.recommendation?.kind === 'simulated_rollback' ? ['finding'] : [])];
  const stable = status === 'open' && !anchor && decision !== 'approved' && isStable(snapshot.signal);
  return { refusal: !stable ? 'no_incident_needs_complete_stable_data' : refusedBy.length ? 'no_incident_contradicted_by_health' : null,
    refusedBy, acknowledge, reasonRequired: acknowledge.length > 0 };
}

export function measurementPlan(snapshot) {
  const { hash, ...body } = snapshot, { signal } = body;
  check(digest(body) === hash, 'snapshot_hash_mismatch');
  check(body.version === POLICY.version && body.policyHash === digest(POLICY), 'measurement_policy_mismatch');
  // Recovery is measured against a detected drop; without one there is no incident rate to recover from.
  check(signal.detected, 'incident_not_detected');
  return { version: POLICY.version, policyHash: digest(POLICY), snapshotHash: hash, affected: POLICY.cohorts[0], control: POLICY.cohorts[1],
    windows: 2, windowMinutes: POLICY.windowMinutes, completionMinutes: POLICY.completionMinutes, arrivalMinutes: POLICY.arrivalMinutes,
    minimumIntentsPerWindow: POLICY.minimumIntents, baselinePercent: signal.baseline.conversionPercent,
    incidentPercent: signal.incident.conversionPercent, targetPercent: signal.baseline.conversionPercent - POLICY.recoveryTolerancePoints,
    controlBaselinePercent: signal.controlBaseline.conversionPercent,
    controlTolerancePoints: POLICY.controlTolerancePoints, anchor: 'actual_execution_or_explicit_no_action' };
}

// snapshot: the one the decision was made on. The plan is rebuilt from it, so a stored plan that has changed is refused.
export function assessOutcome(capture, plan, snapshot, anchor, periodStart = anchor) {
  check(digest(plan) === digest(measurementPlan(snapshot)), 'measurement_plan_mismatch');
  const windows = Array.from({ length: plan.windows }, (_, i) => ({ start: addMinutes(periodStart, i * plan.windowMinutes),
    end: addMinutes(periodStart, (i + 1) * plan.windowMinutes) }));
  const measureOne = measurer(capture);
  const rows = windows.flatMap(window => POLICY.cohorts.map(cohort => measureOne({ ...window, cohort })));
  const end = windows.at(-1).end;
  const complete = rows.every(r => r.sufficient);
  const affected = rows.filter(r => r.cohort === plan.affected), controls = rows.filter(r => r.cohort === plan.control);
  const total = (records, key) => records.reduce((n, r) => n + r[key], 0);
  const observedPercent = complete ? rate(total(affected, 'successes'), total(affected, 'intents')) : null;
  const changePoints = complete ? observedPercent - plan.incidentPercent : null;
  const controlsStable = complete && controls.every(r => Math.abs(r.conversionPercent - plan.controlBaselinePercent) <= plan.controlTolerancePoints);
  const met = complete && controlsStable && affected.every(r => r.conversionPercent >= plan.targetPercent);
  return { planHash: digest(plan), anchor, start: periodStart, end, asOf: capture.asOf, rows,
    state: !complete ? 'inconclusive' : met ? 'criterion_met' : 'criterion_not_met', observedPercent, changePoints,
    direction: !complete ? 'unknown' : changePoints > 0 ? 'improved' : changePoints < 0 ? 'worsened' : 'unchanged',
    controlsStable, causalClaim: false, caveat: 'Observed conversion in a synthetic world; this does not prove causality or real customer impact.' };
}
