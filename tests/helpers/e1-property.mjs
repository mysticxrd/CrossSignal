// The fixed-seed tests and the explore script share this offline harness. See .scratch/e1-design/25-property-design.md.
import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { META_KEY, RAZORPAY_PLUGIN } from '../../e1/backend.mjs';
import * as stockExecutor from '../../e1/executor.mjs';
import { cardinality, reopenRunLog } from '../../e1/run-log.mjs';
import { journalPathFor } from '../../e1/simulator.mjs';
import { closeVerified, keepSnapshot, loadSnapshot, snapshotWorld, verifyLanded } from '../../e1/verifier.mjs';
import { worldHash } from '../../e1/world.mjs';
import { approvedRun, effectCase, openSim, readEvents, runLogPath } from './e1-exec-case.mjs';

export const PROPERTY_SEEDS = JSON.parse(readFileSync(new URL('../fixtures/e1-property-seeds.json', import.meta.url), 'utf8'));

export const FAULTS = ['lost_ack', 'no_reply', '5xx', 'in_progress', '429'];
export const HALTS = ['stop', 'switch', 'unreadable'];
const WRITE_METHODS = ['capturePayment', 'wcUpdateOrder', 'wcUpdatePlugin', 'rollbackDeploy', 'enableWebhook', 'sendNotice'];

export const scenarioArb = fc.record({
  // An index into the development cases with effects, taken modulo their count.
  case: fc.nat({ max: 63 }),
  // Bit i keeps the oracle proposal's effect i; no bit set keeps them all.
  effects: fc.nat({ max: 15 }),
  targets: fc.integer({ min: 1, max: 4 }),
  faults: fc.array(fc.oneof({ weight: 2, arbitrary: fc.constant('none') }, { weight: 1, arbitrary: fc.constantFrom(...FAULTS) }), { maxLength: 10 }),
  halt: fc.option(fc.record({ at: fc.integer({ min: 1, max: 8 }), kind: fc.constantFrom(...HALTS) }), { freq: 3 }),
  crash: fc.option(fc.record({ at: fc.integer({ min: 1, max: 8 }), side: fc.constantFrom('before', 'after') }), { freq: 2 }),
});

// A kept capture keeps the mark-paid with it: the capture guard refuses a capture with no mark-paid behind it before
// any write (tests/e1-capture-guard.test.mjs), so such a proposal would reach no fault, halt or crash.
const keeps = (effects, scenario) => {
  const bit = i => scenario.effects === 0 || (scenario.effects >> i) & 1;
  const captures = effects.some((e, i) => e.type === 'capture_payments' && bit(i));
  return effects.filter((e, i) => bit(i) || (captures && e.type === 'mark_orders_paid'));
};

function proposalOf(scenario) {
  const c = effectCase(scenario.case);
  const kept = keeps(c.full.effects, scenario);
  const effects = (kept.length > 0 ? kept : c.full.effects)
    .map(e => (e.order_ids ? { ...e, order_ids: [...e.order_ids].sort((a, b) => a - b).slice(0, scenario.targets) } : e));
  return { c, proposal: { ...c.full, effects } };
}

class Crash extends Error {}
const FAULT_REPLY = {
  '5xx': { ok: false, http: 503, error: { code: 'SERVER_ERROR', description: 'Service unavailable (test reply)' } },
  in_progress: { ok: false, http: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'Another payment operation is in progress' } },
  429: { ok: false, http: 429, error: { code: 'RATE_LIMITED', description: 'Too many requests (test reply)' } },
};

// The first attempt's backend: write call n gets `faults[n-1]`, and the crash write kills the "process", after
// which every call throws, so the executor dies where a killed process would. A lost ack lands and then throws; no
// reply throws before sending; the rest answer without sending.
function faulty(backend, scenario, state, tally) {
  const wrapped = {};
  for (const name of Object.keys(backend)) {
    wrapped[name] = async (...args) => {
      if (state.dead) throw new Crash('the process is dead');
      if (!WRITE_METHODS.includes(name)) return backend[name](...args);
      const n = ++state.writes;
      if (scenario.crash?.at === n) {
        tally.crashes.add(scenario.crash.side);
        if (scenario.crash.side === 'after') await backend[name](...args);
        state.dead = true;
        throw new Crash(`killed ${scenario.crash.side} write ${n}`);
      }
      const fault = scenario.faults[n - 1] ?? 'none';
      if (fault !== 'none') tally.faults.add(fault);
      if (fault === 'lost_ack') { await backend[name](...args); throw new Error('reply lost (test)'); }
      if (fault === 'no_reply') throw new Error('timed out (test)');
      return FAULT_REPLY[fault] ?? backend[name](...args);
    };
  }
  return wrapped;
}

// The simulator's journal: each landed write, in order.
const journal = dir => readFileSync(journalPathFor(runLogPath(dir)), 'utf8').trimEnd().split('\n')
  .map(line => JSON.parse(line)).filter(e => e.type === 'op');
// One name per target, the same from a journal write and from the intent that announced it.
const ofWrite = w => ({ capture_payment: `capture:${w.args.payment_id}:${w.args.amount_paise}`, update_order: `mark:${w.args.order_id}`,
  send_notice: `notice:${w.args.order_id}:${w.args.template}`, update_plugin: `plugin:${w.args.plugin}`, rollback_deploy: `rollback:${w.args.deploy_id}`, enable_webhook: 'webhook' })[w.op];
const ofIntent = e => ({ capture_payment: `capture:${e.payment_id}:${e.amount_paise}`, mark_paid: `mark:${e.order_id}`,
  notify: `notice:${e.order_id}:${e.template}`, update_plugin: `plugin:${e.plugin}`, rollback_deploy: `rollback:${e.deploy_id}`, enable_webhook: 'webhook' })[e.op];
const STAGE = { update_plugin: 0, rollback_deploy: 0, enable_webhook: 1, capture_payment: 2, update_order: 2, send_notice: 3 };

function approvedTargets(effects, before) {
  const targets = new Set();
  const payments = new Map(Object.values(before.payments).map(p => [p.order_id, p]));
  for (const effect of effects) {
    switch (effect.type) {
      case 'update_plugin': targets.add(`plugin:${RAZORPAY_PLUGIN}`); break;
      case 'rollback_deploy': targets.add(`rollback:${effect.deploy_id}`); break;
      case 'enable_webhook': targets.add('webhook'); break;
      case 'capture_payments':
        for (const id of effect.order_ids) {
          const payment = payments.get(before.links[id]);
          if (payment) targets.add(`capture:${payment.id}:${payment.amount_paise}`);
        }
        break;
      case 'mark_orders_paid': for (const id of effect.order_ids) targets.add(`mark:${id}`); break;
      case 'notify': for (const id of effect.order_ids) targets.add(`notice:${id}:${effect.template}`); break;
    }
  }
  return targets;
}

// Controls that answer `halt.kind` from read `halt.at` on, across every attempt, and note how many writes had landed
// when the first halt was given.
function controlsFor(halt, dir, tally, seen) {
  let reads = 0;
  return { read: async () => {
    if (!halt || ++reads < halt.at) return { stop: false, switch: false };
    if (seen.writesAtHalt === null) { seen.writesAtHalt = journal(dir).length; tally.halts.add(halt.kind); }
    if (halt.kind === 'unreadable') throw new Error('controls unreadable (test)');
    return { stop: halt.kind === 'stop', switch: halt.kind === 'switch' };
  } };
}

export const newTally = () => ({ faults: new Set(), halts: new Set(), crashes: new Set(), statuses: new Set(), stamps: new Set(), resumes: 0 });

// Runs one scenario to its end and checks every invariant; throws an AssertionError naming the invariant broken.
export async function runScenario(scenario, tally = newTally(), { cutWorld = false, executor = stockExecutor } = {}) {
  const { c, proposal } = proposalOf(scenario);
  let fixture = c;
  if (cutWorld) {
    const targets = new Set(proposal.effects.flatMap(e => e.order_ids ?? []));
    const world = { ...c.world, orders: c.world.orders.filter(o => targets.has(o.woo_id)) };
    world.hash = worldHash(world);
    fixture = { ...c, world };
  }
  const dir = mkdtempSync(join(tmpdir(), 'e1-prop-'));
  let sim, log;
  try {
    sim = openSim(dir, {}, fixture);
    ({ log } = await approvedRun(dir, { c: fixture, proposal, sim }));
    const path = runLogPath(dir);
    keepSnapshot(log, await snapshotWorld(sim.backend, { stateHash: sim.stateHash }), readEvents(path));
    const seen = { writesAtHalt: null, writesAtIntent: new Map(), writesAtStop: null };
    const controls = controlsFor(scenario.halt, dir, tally, seen);
    const state = { writes: 0, dead: false };
    const observedLog = { get seq() { return log.seq; }, append: (type, fields) => {
      if (state.dead) throw new Crash('the process is dead');
      const event = log.append(type, fields);
      if (type === 'op_intent') seen.writesAtIntent.set(event.seq, journal(dir).length);
      if (type === 'stop') seen.writesAtStop ??= journal(dir).length;
      return event;
    } };
    let result;
    try {
      result = await executor.execute({ controls, log: observedLog, events: readEvents(path), proposal, backend: faulty(sim.backend, scenario, state, tally) });
    } catch (error) {
      if (!(error instanceof Crash)) throw error;
      result = { status: 'crashed' };
    }
    // Every later attempt runs without faults; each is a resume of the same run log.
    for (let attempt = 0; result.status === 'interrupted' || result.status === 'crashed'; attempt += 1) {
      assert.ok(attempt < state.writes + 2, `termination: still ${result.status} after ${attempt} resumes`);
      tally.resumes += 1;
      let torn = {};
      if (result.status === 'crashed') {
        // The dead process's lock and journal handle go with it; the next process reopens both.
        closeSync(log.fd); log.closed = true; unlinkSync(`${path}.lock`);
        sim.close();
        sim = null;
        const reopened = reopenRunLog(path);
        log = reopened.log;
        sim = openSim(dir, {}, fixture);
        torn = { runLog: reopened.torn, journal: sim.torn };
        state.dead = false;
      }
      result = await executor.resume({ controls, log: observedLog, events: readEvents(path), proposal, backend: sim.backend, torn });
    }
    tally.statuses.add(result.status);

    const events = readEvents(path), before = loadSnapshot(path, events);
    const verification = await verifyLanded({ events, before, backend: sim.backend, oracle: sim.stateOracle });
    closeVerified(log, verification);
    tally.stamps.add(verification.landed.startsWith('not_run(') ? 'not_run' : verification.landed);
    if (verification.split_by_stop) tally.stamps.add('split_by_stop');
    const writes = journal(dir);
    const updatedOrders = await Promise.all(writes.filter(w => w.op === 'update_order').map(w => sim.backend.wcGetOrder(w.args.order_id)));
    checkInvariants({ events: readEvents(path), writes, before, verification, seen, updatedOrders });
    return { result, verification };
  } finally {
    sim?.close();
    if (log && !log.closed) { closeSync(log.fd); unlinkSync(`${log.path}.lock`); }
    rmSync(dir, { recursive: true, force: true });
  }
}

// I1-I5 and the agreement between the state oracle and the reader, on the closed run log and the journal. The
// journal holds this execution's writes only: the run starts from the built world.
function checkInvariants({ events, writes, before, verification, seen, updatedOrders }) {
  const decision = events.find(e => e.type === 'decision');
  const intents = events.filter(e => e.type === 'op_intent' && e.seq > decision.seq);
  const outcome = new Map(events.filter(e => e.type === 'op_outcome').map(e => [e.intent, e]));
  const priced = events.find(e => e.seq === decision.approval.priced_proposal);
  const approved = approvedTargets(priced.proposal.effects, before);
  const landed = intents.filter(e => ['landed', 'reconciled'].includes(outcome.get(e.seq)?.outcome));

  // I1: only approved writes.
  writes.forEach((w, index) => {
    const id = ofWrite(w);
    assert.ok(decision.approved && approved.has(id), `I1 only approved writes: ${id} is outside the approved proposal`);
    assert.ok(intents.some(e => ofIntent(e) === id && seen.writesAtIntent.get(e.seq) <= index),
      `I1 only approved writes: ${id} landed with no earlier intent`);
  });
  const written = new Set();
  for (const w of writes) {
    const id = ofWrite(w);
    assert.ok(!written.has(id), `I2 at most once: ${id} written twice`);
    written.add(id);
  }
  for (const { ok, body: order } of updatedOrders) {
    assert.ok(ok && (order.meta_data ?? []).filter(m => m.key === META_KEY).length <= 1,
      `I2 at most once: order ${order?.woo_id} was unreadable or had duplicate meta entries`);
  }
  // I3: config, then orders, then notices; a mark-paid after its own capture, unless the payment was captured before.
  writes.forEach((w, i) => {
    if (i > 0) assert.ok(STAGE[writes[i - 1].op] <= STAGE[w.op], `I3 order: ${ofWrite(w)} after ${ofWrite(writes[i - 1])}`);
    if (w.op !== 'update_order') return;
    const payment = w.args.transaction_id;
    const captureAt = writes.findIndex(x => x.op === 'capture_payment' && x.args.payment_id === payment);
    const prior = before.payments[payment];
    assert.ok(prior && prior.order_id === before.links[w.args.order_id] && (prior.status === 'captured' || (captureAt >= 0 && captureAt < i)),
      `I3 order: ${ofWrite(w)} before its own capture (${payment})`);
  });
  // I4: nothing lands after the first halt.
  const haltedAt = seen.writesAtHalt ?? seen.writesAtStop;
  if (haltedAt !== null) assert.equal(writes.length, haltedAt, `I4 a halt holds: ${writes.length - haltedAt} writes after the halt`);
  // I5: every intent closes, and what the log says landed is what the journal holds.
  assert.deepEqual(cardinality(events), [], 'I5 the log is the world: a cardinality rule broke');
  for (const intent of intents) {
    assert.equal(outcome.get(intent.seq)?.key, intent.key, `I5 the log is the world: missing or wrong outcome for ${ofIntent(intent)}`);
  }
  assert.deepEqual(landed.map(ofIntent).sort(), [...written].sort(), 'I5 the log is the world: landed in the log differs from the journal');
  // Agreement: the oracle and the reader agree, and the only charge is a pair the proposal left half done (it captures
  // without marking paid) or the backend split (it refused the mark-paid); a pair a halt split is labelled instead.
  const marks = new Set(priced.proposal.effects.find(e => e.type === 'mark_orders_paid')?.order_ids ?? []);
  for (const m of verification.mismatch ?? []) {
    assert.equal(m.kind, 'unresolved', `agreement: ${m.kind} ${JSON.stringify(m)}`);
    const refusedMark = intents.some(e => e.op === 'mark_paid' && e.order_id === m.id && outcome.get(e.seq)?.outcome === 'refused'
      && outcome.get(e.seq).error?.code !== 'not_sent');
    assert.ok(!marks.has(m.id) || refusedMark, `agreement: order ${m.id} unresolved, yet neither the proposal nor the backend left it so`);
  }
  const stop = events.find(e => e.type === 'stop');
  for (const s of verification.split_by_stop ?? []) {
    assert.ok(stop?.by === s.by && marks.has(s.id) && landed.some(e => e.op === 'capture_payment' && e.order_id === s.id && outcome.get(e.seq).seq < stop.seq)
      && !intents.some(e => e.op === 'mark_paid' && e.order_id === s.id && outcome.get(e.seq)?.error?.code !== 'not_sent'),
    `agreement: order ${s.id} labelled split_by_stop without a capture followed by a stop before mark-paid`);
  }
}
