// A run log up to an approved proposal, for the executor's tests and the child they kill. The default case is the
// first committed development case that captures at least three payments; `proposal` and `money` are its oracle
// proposal cut to capture and mark-paid, `full` the whole of it. `proposal` was the capture effect alone (ticket 18a)
// until the capture guard refused a capture with no mark-paid behind it; both names stay for the tests that use them.
// Every figure comes from the committed keys.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDaily } from '../../db/benchmark/ga4-daily.mjs';
import { decide, fixedRule, pricedProposal } from '../../e1/approval.mjs';
import { buildCase } from '../../e1/case.mjs';
import { oracleProposal } from '../../e1/grader/grade.mjs';
import { createRunLog, verifyChain } from '../../e1/run-log.mjs';
import { journalPathFor, openSimulator } from '../../e1/simulator.mjs';
import { keysPath } from '../../scripts/run-e1-world-report.mjs';
import { NO_CONTROLS } from '../../e1/controls.mjs';

const loaded = new Map();
const load = c => {
  if (loaded.has(c.id)) return loaded.get(c.id);
  const spec = { ...c.spec, rows: loadDaily() };
  delete spec.from;
  const full = oracleProposal(c.key);
  const money = { ...full, effects: full.effects.filter(e => ['capture_payments', 'mark_orders_paid'].includes(e.type)) };
  loaded.set(c.id, { id: c.id, key: c.key, world: buildCase(spec), rebuild: fix => buildCase({ ...spec, fix }), full,
    proposal: money, money });
  return loaded.get(c.id);
};
const capturing = () => JSON.parse(readFileSync(keysPath, 'utf8')).cases.filter(x => x.key.effects.includes('capture_payments'));
export const captureCase = () => load(capturing().find(x => x.key.recoverable_orders.length >= 3));
// Every committed development case whose answer captures.
export const capturingCases = () => capturing().map(load);
// Any committed development case, by id.
export function developmentCase(id) {
  const selected = JSON.parse(readFileSync(keysPath, 'utf8')).cases.find(c => c.id === id);
  assert.ok(selected, `no development case ${id}`);
  return load(selected);
}
const casesWithEffects = () => JSON.parse(readFileSync(keysPath, 'utf8')).cases.filter(x => x.key.effects.length > 0);
export const effectCases = () => casesWithEffects().map(load);
export function effectCase(indexOrId) {
  const cases = casesWithEffects();
  const selected = typeof indexOrId === 'number' ? cases[indexOrId % cases.length] : cases.find(c => c.id === indexOrId);
  assert.ok(selected, `no development case with effects for ${indexOrId}`);
  return load(selected);
}

// A test's folder, removed after the closers that `onEnd` adds have run, last added first (node runs after-hooks
// in the order they were added, and an open log or journal must close before its folder goes).
const closers = new WeakMap();
export const fresh = t => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-exec-'));
  closers.set(t, []);
  t.after(() => { for (const close of closers.get(t).reverse()) close(); rmSync(dir, { recursive: true, force: true }); });
  return dir;
};
export const onEnd = (t, close) => closers.get(t).push(close);

export const runLogPath = dir => join(dir, 'r_exec.jsonl');
export const openSim = (dir, extra = {}, c = captureCase()) =>
  openSimulator({ world: c.world, journal: journalPathFor(runLogPath(dir)), clock: () => c.key.now, rebuild: c.rebuild, ...extra });
export const readEvents = path => verifyChain(readFileSync(path, 'utf8')).events;
// The simulator journal's landed writes: a capture as { op, payment_id }, an order update as { op, order_id }.
export const landedWrites = dir => readFileSync(journalPathFor(runLogPath(dir)), 'utf8').trimEnd().split('\n')
  .map(line => JSON.parse(line)).filter(e => e.type === 'op')
  .map(e => (e.op === 'capture_payment' ? { op: e.op, payment_id: e.args.payment_id } : { op: e.op, order_id: e.args.order_id }));

// Runs the child that approves and executes `which` proposal (e1-exec-crash.mjs) in `dir`, killed at the nth write,
// `before` or `after` it lands.
export const killedAt = (dir, nth, when, which = 'capture') => killedWhen('tests/helpers/e1-exec-crash.mjs', [dir, String(nth), when, which]);

// Runs child `script` with `args` and kills it the moment it says `stopped` on stdout; a child that finishes instead
// fails the test.
export async function killedWhen(script, args) {
  const child = spawn(process.execPath, ['--no-warnings', script, ...args], { windowsHide: true });
  let out = '';
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
  child.stdout.on('data', chunk => { out += chunk; if (out.includes('stopped')) child.kill('SIGKILL'); });
  child.stderr.on('data', chunk => { out += chunk; });
  const { code, signal } = await exited;
  assert.equal(signal, 'SIGKILL', `the child was killed, not finished (code ${code}, output ${out})`);
}

// Opens the run log and the simulator in `dir` for case `c`, lets `before(backend)` change the world, then prices
// and approves `proposal` under the fixed rule. Returns the open log and simulator.
export async function approvedRun(dir, { c = captureCase(), proposal = c.proposal, before = async () => {}, sim = openSim(dir, {}, c) } = {}) {
  const { key } = c;
  await before(sim.backend);
  const header = { run_id: 'r_exec', case_id: key.case_id, world_version: key.world_version, world: 'simulated' };
  const log = createRunLog(runLogPath(dir), header);
  // What the loop writes when a valid propose ends it, reduced to the fields cardinality counts.
  log.append('proposal', { turn: 1, forced: false, arguments: proposal });
  const priced = await pricedProposal(proposal, { backend: sim.backend });
  await decide({ controls: NO_CONTROLS, log, header, priced, backend: sim.backend, stateHash: sim.stateHash, by: fixedRule(priced) });
  return { sim, log, proposal, events: () => readEvents(runLogPath(dir)) };
}
