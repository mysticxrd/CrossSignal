import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { execute, opKey, resume } from '../e1/executor.mjs';
import { RAZORPAY_PLUGIN } from '../e1/backend.mjs';
import { cardinality, reopenRunLog } from '../e1/run-log.mjs';
import { approvedRun, captureCase, effectCases, fresh, landedWrites, onEnd, openSim, readEvents, runLogPath } from './helpers/e1-exec-case.mjs';
import { NO_CONTROLS } from '../e1/controls.mjs';

// Ticket 18c: the config writes (plugin, deploy, webhook) and customer notices, in the fixed order, each reconciled
// by a re-read. Every figure comes from a committed development case's key, the simulator's reads and the run log.
const RANK = { update_plugin: 0, rollback_deploy: 0, enable_webhook: 1, capture_payment: 2, mark_paid: 2, notify: 3 };
const closeProposed = log => {
  log.append('stamp', { status: 'proposed', landed: 'not_run(proposed)', fixed: 'not_run(proposed)', realised: 'not_run(proposed)' });
  log.close('proposed');
};
const pluginVersion = async backend => (await backend.wcSystemStatus()).body.plugins.find(p => p.plugin === RAZORPAY_PLUGIN).version;
const latestDeploy = async backend => (await backend.listDeploys({ per_page: 100, offset: 0 })).body.at(-1);
const targetsOf = (proposal, type) => [...new Set(proposal.effects.filter(e => e.type === type).flatMap(e => e.order_ids))].sort((a, b) => a - b);

for (const c of effectCases()) {
  test(`${c.id}: its whole oracle proposal executes to the end in the fixed order, each write once`, async t => {
    const dir = fresh(t);
    const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: c.full });
    onEnd(t, () => sim.close());
    const before = { plugin: await pluginVersion(sim.backend), deploy: await latestDeploy(sim.backend) };
    assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend })).status, 'applied');
    const intents = events().filter(e => e.type === 'op_intent');
    const ranks = intents.map(e => RANK[e.op]);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), 'config, then webhook, then orders, then notices');
    assert.deepEqual(events().filter(e => e.type === 'op_outcome').map(e => e.outcome), intents.map(() => 'landed'));
    assert.equal(landedWrites(dir).length, intents.length, 'one landed write per intent');
    const types = new Set(c.key.effects);
    if (types.has('update_plugin')) assert.notEqual(await pluginVersion(sim.backend), before.plugin);
    if (types.has('rollback_deploy')) assert.equal((await latestDeploy(sim.backend)).description, `Roll back: ${before.deploy.description}`);
    if (types.has('enable_webhook')) assert.equal((await sim.backend.fetchWebhook()).body.active, true);
    const nonce = events().find(e => e.type === 'decision').approval.nonce;
    for (const id of targetsOf(proposal, 'notify')) assert.equal((await sim.backend.fetchNotice(opKey(nonce, 'notify', id))).body.order_id, id);
    closeProposed(log);
    assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
  });
}

const notifyCase = () => effectCases().find(c => c.key.effects.includes('notify'));

test('lost ack on a notice: found by its key and logged reconciled, and the store holds one', async t => {
  const dir = fresh(t);
  const c = notifyCase();
  const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: c.full });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  const [first] = targetsOf(proposal, 'notify');
  // The first notice lands and its reply is lost; the rest answer as normal.
  let lost = false;
  const backend = { ...sim.backend, sendNotice: async args => {
    const reply = await sim.backend.sendNotice(args);
    if (lost) return reply;
    lost = true;
    throw new Error('connection reset after sending');
  } };
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend })).status, 'applied');
  const intent = events().find(e => e.type === 'op_intent' && e.order_id === first);
  const outcome = events().find(e => e.type === 'op_outcome' && e.intent === intent.seq);
  assert.deepEqual([outcome.outcome, outcome.http], ['reconciled', null]);
  assert.equal((await sim.backend.fetchNotice(intent.key)).body.order_id, first);
  assert.equal(landedWrites(dir).filter(w => w.op === 'send_notice' && w.order_id === first).length, 1, 'the store holds one');
});

test('the notice store refuses a key it has seen, and keeps the first notice', async t => {
  const dir = fresh(t);
  const c = notifyCase();
  const sim = openSim(dir, {}, c);
  onEnd(t, () => sim.close());
  const [first, second] = targetsOf(c.full, 'notify');
  const template = c.full.effects.find(e => e.type === 'notify').template;
  assert.equal((await sim.backend.sendNotice({ key: 'k1', order_id: first, template })).http, 200);
  const repeat = await sim.backend.sendNotice({ key: 'k1', order_id: second, template });
  assert.deepEqual([repeat.http, repeat.error.code], [409, 'DUPLICATE_KEY']);
  assert.equal((await sim.backend.fetchNotice('k1')).body.order_id, first);
  assert.equal(landedWrites(dir).length, 1);
});

test('a config write is journalled: a reopened simulator shows the fix and the same state', async t => {
  const dir = fresh(t);
  const c = captureCase();
  const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: c.full });
  onEnd(t, () => log.close('crashed'));
  assert.ok(c.key.effects.includes('update_plugin'), 'the case updates the plugin');
  await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend: sim.backend });
  const after = { hash: sim.stateHash(), plugin: await pluginVersion(sim.backend) };
  sim.close();
  const reopened = openSim(dir, {}, c);
  onEnd(t, () => reopened.close());
  assert.deepEqual({ hash: reopened.stateHash(), plugin: await pluginVersion(reopened.backend) }, after);
});

test('crash after the plugin update lands: resume reconciles it by its version and runs the rest once', async t => {
  const dir = fresh(t);
  const child = spawn(process.execPath, ['tests/helpers/e1-exec-crash.mjs', dir, '1', 'after', 'full'], { windowsHide: true });
  let out = '';
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
  child.stdout.on('data', chunk => { out += chunk; if (out.includes('stopped')) child.kill('SIGKILL'); });
  child.stderr.on('data', chunk => { out += chunk; });
  assert.equal((await exited).signal, 'SIGKILL', `the child was killed, not finished (output ${out})`);
  const dangling = readEvents(runLogPath(dir)).filter(e => e.type === 'op_intent').at(-1);
  assert.equal(dangling.op, 'update_plugin', 'the first write is the plugin update');
  const { log, events, torn } = reopenRunLog(runLogPath(dir), { takeStale: true });
  const sim = openSim(dir);
  onEnd(t, () => sim.close());
  const sent = [];
  const backend = { ...sim.backend, wcUpdatePlugin: async plugin => { sent.push(plugin); return sim.backend.wcUpdatePlugin(plugin); } };
  const result = await resume({ controls: NO_CONTROLS, log, events, proposal: captureCase().full, backend, torn: { runLog: torn, journal: sim.torn } });
  assert.equal(result.status, 'applied');
  assert.deepEqual(sent, [], 'the landed update is never sent again');
  assert.equal(readEvents(runLogPath(dir)).find(e => e.type === 'op_outcome' && e.intent === dangling.seq).outcome, 'reconciled');
  const writes = landedWrites(dir);
  assert.equal(writes.filter(w => w.op === 'update_plugin').length, 1);
  assert.equal(new Set(writes.map(w => JSON.stringify(w))).size, writes.length, 'no write lands twice');
  closeProposed(log);
  assert.deepEqual(cardinality(readEvents(runLogPath(dir))), []);
});

test('a fix the simulator cannot build throws before its write is journalled, and the journal still reopens', async t => {
  const dir = fresh(t);
  const c = captureCase();
  const sim = openSim(dir, { rebuild: undefined }, c);
  await assert.rejects(sim.backend.wcUpdatePlugin(RAZORPAY_PLUGIN), /a fix needs `rebuild`/);
  sim.close();
  assert.equal(landedWrites(dir).length, 0);
  const reopened = openSim(dir, {}, c);
  onEnd(t, () => reopened.close());
  assert.equal((await reopened.backend.wcUpdatePlugin(RAZORPAY_PLUGIN)).http, 200);
});

test('a read plan needs that the backend refuses stops the proposal before any write', async t => {
  const dir = fresh(t);
  const c = effectCases().find(x => x.key.effects.includes('enable_webhook'));
  const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: c.full });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  let reads = 0;
  // The approval check reads the webhook first; the plan's read after it is refused.
  const backend = { ...sim.backend, fetchWebhook: async () => (++reads > 1 ? { ok: false, http: 503, error: { code: 'SERVER_ERROR' } } : sim.backend.fetchWebhook()) };
  const result = await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend });
  assert.deepEqual([result.status, result.refusal], ['refused', 'read_refused']);
  assert.equal(landedWrites(dir).length, 0);
});

test('lost ack on enabling a disabled webhook: its flag proves it landed, logged reconciled and sent once', async t => {
  const dir = fresh(t);
  const c = effectCases().find(x => x.key.effects.includes('enable_webhook'));
  const { sim, log, proposal, events } = await approvedRun(dir, { c, proposal: c.full });
  onEnd(t, () => { sim.close(); log.close('crashed'); });
  assert.equal((await sim.backend.fetchWebhook()).body.active, false, 'the webhook is disabled when the run starts');
  const backend = { ...sim.backend, enableWebhook: async () => { await sim.backend.enableWebhook(); throw new Error('connection reset after sending'); } };
  assert.equal((await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend })).status, 'applied');
  const intent = events().find(e => e.type === 'op_intent' && e.op === 'enable_webhook');
  assert.equal(events().find(e => e.type === 'op_outcome' && e.intent === intent.seq).outcome, 'reconciled');
  assert.equal(landedWrites(dir).filter(w => w.op === 'enable_webhook').length, 1);
});
