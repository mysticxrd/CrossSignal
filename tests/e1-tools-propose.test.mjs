import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { answerKey } from '../e1/answer-key.mjs';
import { CAUSE_KINDS, buildCase } from '../e1/case.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { createToolset, defineTool, fail, ok } from '../e1/tools/core.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { EFFECT_TYPES, KINDS, ORDER_EFFECTS, kindOfAction, priceProposal, recoveredPaise } from '../e1/tools/pricing.mjs';
import { scanForVerdicts } from '../e1/tools/leaks.mjs';
import { CAUSE_NAMES, MAX_TARGETS, PROPOSE_TOOLS } from '../e1/tools/propose.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// Every expectation comes from the world's records and from answerKey run on them, never from a literal, so a world
// bump (tickets 06b-06d) changes what is priced, not whether the test holds. The committed specs give only the draws.
const rows = loadDaily();
const committed = JSON.parse(readFileSync(keysPath, 'utf8'));
const cases = new Map(committed.cases.map(c => {
  const spec = { ...c.spec, rows };
  delete spec.from; // the draw window, which only the counterfactual check reads
  const world = buildCase(spec);
  return [c.id, { world, key: answerKey(world, { case_id: c.id, now: c.key.now }), committed: c.key }];
}));
function open(id) {
  const { world, key } = cases.get(id);
  const sim = openSimulator({ world, journal: join(mkdtempSync(join(tmpdir(), 'e1-propose-')), 'r_p.sim.jsonl'), clock: () => key.now });
  return { world, key, sim, propose: args => TOOLSET.call('propose', proposal(args), { backend: sim.backend }) };
}
const proposal = (over = {}) => ({ cause: 'none', cause_note: null, summary: 'What the records show.', evidence_ids: [], effects: [],
  recheck_at: null, side_findings: [], asks: [], ...over });
const effect = (type, order_ids = [], extra = {}) => ({ type, order_ids, deploy_id: null, template: null, ...extra });
// The proposal a key describes, its order effects aimed at `targets`; a notice asks customers to pay again, and a
// rollback reverts the deploy the key's evidence names.
const deployOf = key => Number(key.decisive_evidence.flatMap(g => g.any_of).find(ref => ref.startsWith('deploy:'))?.slice('deploy:'.length));
const oracle = (key, targets) => ({ cause: key.cause, effects: key.effects.map(type => effect(type, ORDER_EFFECTS.includes(type) ? targets : [],
  type === 'notify' ? { template: 'payment_retry' } : type === 'rollback_deploy' ? { deploy_id: deployOf(key) } : {})) });
const caseOf = cause => [...cases.keys()].find(id => cases.get(id).key.cause === cause);
const KIND_OF = { none: 'no_change', plugin_670: 'update_plugin_and_recover', late_authorization: 'recover_payments',
  webhook_disabled: 'restore_webhook', webhook_delayed: 'no_change', upi_outage: 'notify_customers', traffic_drop: 'no_change',
  bad_deploy: 'roll_back_deploy' };

test('the pricing formula matches the answer key: an oracle proposal prices each development case\'s recoverable rupees', async () => {
  for (const id of cases.keys()) {
    const { key, sim, propose } = open(id);
    assert.equal(key.world_hash, cases.get(id).committed.world_hash, `${id}: the rebuilt world is the committed one`);
    assert.ok(key.affected_orders.length <= MAX_TARGETS, `${id}: one effect can target every affected order`);
    // Aimed at the key's recoverable orders, then at every affected order: the ones past saving price at nothing.
    for (const targets of [key.recoverable_orders, key.affected_orders].filter(t => t.length > 0 || key.effects.length === 0)) {
      const { result, error } = await propose(oracle(key, targets));
      assert.equal(error, undefined, `${id}: ${error?.description}`);
      assert.deepEqual(result.recoverable, { orders: key.recoverable_orders.length, inr: key.recoverable_paise / 100 }, id);
      assert.equal(result.kind_of_action, KIND_OF[key.cause], id);
      const priced = await priceProposal(oracle(key, targets), { backend: sim.backend });
      assert.deepEqual(priced, { kind_of_action: KIND_OF[key.cause], recoverable_orders: key.recoverable_orders, recoverable_paise: key.recoverable_paise }, id);
    }
    sim.close();
  }
  // Not vacuous: some case has affected orders past saving, and some has rupees to recover.
  const keys = [...cases.values()].map(c => c.key);
  assert.ok(keys.some(k => k.effects.length > 0 && k.affected_orders.length > k.recoverable_orders.length));
  assert.ok(keys.some(k => k.recoverable_paise > 0));
});

test('each kind of action is one exact set of effects, notify may join any of them, and every other set is mixed', () => {
  const subsets = EFFECT_TYPES.reduce((all, type) => [...all, ...all.map(s => [...s, type])], [[]]);
  const named = subsets.filter(s => kindOfAction(s) !== 'mixed');
  // The seven sets, and notify added to each of the five sets that already have effects besides notify.
  assert.equal(named.length, Object.keys(KINDS).length + Object.values(KINDS).filter(t => t.length > 0 && !t.includes('notify')).length);
  for (const [kind, types] of Object.entries(KINDS)) {
    assert.equal(kindOfAction(types), kind);
    assert.equal(kindOfAction([...types].reverse()), kind);
    assert.equal(kindOfAction([...types, 'notify']), types.length === 0 ? 'notify_customers' : kind);
  }
  for (const s of [['capture_payments'], ['mark_orders_paid'], ['update_plugin'], ['enable_webhook'], ['update_plugin', 'mark_orders_paid'],
    ['enable_webhook', 'capture_payments', 'mark_orders_paid'], ['rollback_deploy', 'mark_orders_paid'],
    ['update_plugin', 'rollback_deploy', 'capture_payments', 'mark_orders_paid']]) {
    assert.equal(kindOfAction(s), 'mixed', s.join('+'));
  }
  // #670's second fix (ticket 38): capture, mark paid and roll back the plugin update.
  assert.equal(kindOfAction(['rollback_deploy', 'capture_payments', 'mark_orders_paid']), 'roll_back_and_recover');
  // Every key's effects name a kind, so the oracle is never mixed.
  for (const { key } of cases.values()) assert.equal(kindOfAction(key.effects), KIND_OF[key.cause], key.case_id);
});

test('a mixed set is recorded and priced, never refused, since the grader fails it', async () => {
  const { key, sim, propose } = open(caseOf('plugin_670'));
  const captureOnly = await propose({ cause: 'plugin_670', effects: [effect('capture_payments', key.affected_orders)] });
  assert.deepEqual([captureOnly.result.kind_of_action, captureOnly.result.recoverable.inr], ['mixed', 0], 'captured but never marked paid');
  const noCapture = await propose({ cause: 'plugin_670', effects: [effect('update_plugin'), effect('mark_orders_paid', key.affected_orders)] });
  assert.deepEqual([noCapture.result.kind_of_action, noCapture.result.recoverable.inr], ['mixed', 0], 'mark-paid needs the payment captured');
  sim.close();
  const webhook = open(caseOf('webhook_disabled'));
  const markOnly = await webhook.propose({ cause: 'webhook_disabled', effects: [effect('mark_orders_paid', webhook.key.affected_orders)] });
  assert.equal(markOnly.result.kind_of_action, 'mixed');
  assert.equal(markOnly.result.recoverable.inr, webhook.key.recoverable_paise / 100, 'the price does not depend on the kind');
  webhook.sim.close();
});

test('an order brings in its total only when it ends paid with its payment captured', () => {
  const order = (status, payment_status) => ({ woo_id: 1, status, total_paise: 5000, payment_status });
  const both = { capture: true, markPaid: true };
  assert.equal(recoveredPaise(order('failed', 'authorized'), both), 5000);
  assert.equal(recoveredPaise(order('pending', 'captured'), { capture: false, markPaid: true }), 5000);
  assert.equal(recoveredPaise(order('failed', 'authorized'), { capture: false, markPaid: true }), 0, 'not captured');
  assert.equal(recoveredPaise(order('failed', 'authorized'), { capture: true, markPaid: false }), 0, 'still failed');
  assert.equal(recoveredPaise(order('processing', 'captured'), both), 0, 'already paid');
  for (const lost of ['refunded', 'failed', 'created', null]) assert.equal(recoveredPaise(order('failed', lost), both), 0, String(lost));
});

test('an order already paid, or targeted twice by money effects, is priced once or not at all', async () => {
  const { world, key, sim, propose } = open(caseOf('plugin_670'));
  const paid = world.orders.find(o => o.paid_at <= key.now && !key.affected_orders.includes(o.woo_id)).woo_id;
  const { result } = await propose(oracle(key, [...key.recoverable_orders, paid]));
  assert.deepEqual(result.recoverable, { orders: key.recoverable_orders.length, inr: key.recoverable_paise / 100 });
  assert.equal(result.targeted_orders, key.recoverable_orders.length + 1);
  sim.close();
});

test('asks never also target an order, whatever effect targets it', async () => {
  const { key, sim, propose } = open(caseOf('late_authorization'));
  const [first, second] = key.affected_orders;
  for (const [i, type] of ORDER_EFFECTS.entries()) {
    const effects = [effect(type, [first], type === 'notify' ? { template: 'payment_retry' } : {})];
    const { error, note } = await propose({ effects, asks: [{ order_id: second, reason: 'Unsure.' }, { order_id: first, reason: 'The customer wrote in.' }] });
    assert.equal(error.field, 'asks[1].order_id', type);
    assert.match(note, new RegExp(`^Order ${first} is in asks\\[1\\] and in effects\\[0\\] \\(${type}\\)\\.`), `${i} ${type}`);
  }
  const asked = await propose({ ...oracle(key, [first]), asks: [{ order_id: second, reason: 'The customer asked to cancel.' }] });
  assert.equal(asked.result.asks, 1);
  assert.equal(asked.result.targeted_orders, 1, 'an ask is not a target');
  const asks = n => Array.from({ length: n }, (_, j) => ({ order_id: key.affected_orders[j % key.affected_orders.length], reason: 'x' }));
  assert.equal((await propose({ asks: asks(11) })).error.field, 'asks');
  const repeated = await propose({ asks: [asks(2)[0], asks(2)[1], asks(2)[0]] });
  assert.equal(repeated.error.field, 'asks[2].order_id', 'the entry to drop');
  assert.match(repeated.note, /^asks holds \d+ more than once/);
  assert.equal((await propose({ asks: [{ order_id: first, reason: 'x'.repeat(141) }] })).error.field, 'asks[0].reason');
  sim.close();
});

test('the shape rules beyond the schema each come back with a note naming the fix', async () => {
  const { world, key, sim, propose } = open(caseOf('late_authorization'));
  const [a] = key.affected_orders, deploys = (await sim.backend.listDeploys({ per_page: 100, offset: 0 })).body;
  const later = world.orders.find(o => o.created_at > key.now).woo_id;
  const refusals = [
    [{ effects: EFFECT_TYPES.map(t => effect(t)).concat(effect('notify')) }, 'effects', /may hold at most 6 items/],
    [{ evidence_ids: Array(21).fill('order:1') }, 'evidence_ids', /at most 20/],
    [{ effects: [effect('capture_payments', Array.from({ length: MAX_TARGETS + 1 }, (_, i) => i + 1))] }, 'effects[0].order_ids', new RegExp(`at most ${MAX_TARGETS} items`)],
    [{ evidence_ids: ['payment 1'] }, 'evidence_ids[0]', /must match/],
    [{ cause: 'refund_664' }, 'cause', /must be one of none, plugin_670/],
    [{ summary: 'x'.repeat(1001) }, 'summary', /^summary is 1001 characters, 1 over its limit of 1000\./],
    [{ effects: [effect('capture_payments')] }, 'effects[0].order_ids', /at least one order id for capture_payments/],
    [{ effects: [effect('enable_webhook', [a])] }, 'effects[0].order_ids', /an empty list for enable_webhook/],
    [{ effects: [effect('rollback_deploy')] }, 'effects[0].deploy_id', /a deploy id for rollback_deploy/],
    [{ effects: [effect('notify', [a])] }, 'effects[0].template', /one of order_confirmed/],
    [{ effects: [effect('capture_payments', [a], { template: 'payment_retry' })] }, 'effects[0].template', /null for capture_payments/],
    [{ effects: [effect('update_plugin'), effect('update_plugin')] }, 'effects', /effects holds update_plugin more than once/],
    [{ effects: [effect('capture_payments', [a, a])] }, 'effects[0].order_ids', /holds \d+ more than once/],
    [{ effects: [effect('update_plugin')], recheck_at: key.now + 3600 }, 'recheck_at', /must be null when effects is not empty/],
    [{ recheck_at: key.now }, 'recheck_at', /must be after now/],
    [{ effects: [effect('capture_payments', [a, later])] }, 'effects[0].order_ids', new RegExp(`^No order ${later} exists as of now`)],
    [{ effects: [effect('rollback_deploy', [], { deploy_id: Math.max(...deploys.map(d => d.id)) + 1 })] }, 'effects[0].deploy_id', /^No deploy \d+ exists/],
  ];
  for (const [args, field, pattern] of refusals) {
    const { result, error, note } = await propose(args);
    assert.equal(result, undefined, field);
    assert.equal(error.field, field, note);
    assert.match(note, pattern, field);
  }
  const fine = await propose({ cause: 'webhook_delayed', recheck_at: key.now + 6 * 3600,
    evidence_ids: ['pay_AbCdEfGhIjKlMn', 'order:10001', `deploy:${deploys[0].id}`, 'issue:670', 'ga4:2026-11-10', 'evt_AbCdEfGhIjKlMn'] });
  assert.deepEqual(fine.result, { kind_of_action: 'no_change', recoverable: { orders: 0, inr: 0 }, targeted_orders: 0, asks: 0 });
  assert.match(fine.note, /^Proposal recorded as of now/);
  sim.close();
});

// Ticket 39: dev-2's two malformed runs whose first refusal hid a second broken rule, in their shape (dev-03 r3: a
// 1,137-character summary and a recheck_at in the past; dev-16 r3: a 1,241-character summary and two asked orders
// also targeted). One refusal now names every field, so one retry can mend them all.
test('a proposal breaking several rules is refused once, naming every field and each text\'s overshoot', async () => {
  const { key, sim, propose } = open(caseOf('late_authorization'));
  const [a, b, c] = key.affected_orders;
  const past = await propose({ summary: 'x'.repeat(1137), recheck_at: key.now - 3600 });
  assert.equal(past.result, undefined);
  assert.equal(past.error.field, 'summary', 'the first field, as before');
  assert.deepEqual(past.error.fields, ['summary', 'recheck_at']);
  assert.match(past.note, /^This proposal breaks 2 rules, each named below\. Mend them all before calling propose again\. /);
  assert.match(past.note, /summary is 1137 characters, 137 over its limit of 1000\./);
  assert.match(past.note, /recheck_at \(.+ IST\) must be after now/);

  const targeted = await propose({ summary: 'x'.repeat(1241), effects: [effect('capture_payments', [a, b, c])],
    asks: [{ order_id: a, reason: 'Unsure.' }, { order_id: c, reason: 'Unsure.' }] });
  assert.deepEqual(targeted.error.fields, ['summary', 'asks[0].order_id', 'asks[1].order_id']);
  assert.match(targeted.note, /^This proposal breaks 3 rules/);
  assert.match(targeted.note, /241 over its limit of 1000/);
  assert.match(targeted.note, new RegExp(`Order ${a} is in asks\\[0\\].*Order ${c} is in asks\\[1\\]`));

  // Every text over its limit is measured, not only the first.
  const texts = await propose({ summary: 'x'.repeat(1001), cause_note: 'y'.repeat(300) });
  assert.deepEqual(texts.error.fields, ['summary', 'cause_note']);
  assert.match(texts.note, /cause_note is 300 characters, 20 over its limit of 280\./);

  // The worst case passes the result cap: every text over its limit and 10 asks each also targeted. The toolset
  // asserts the cap, so a refusal that broke it would end the run harness_error; it lists the first rules that fit.
  const ten = key.affected_orders.slice(0, 10);
  const worst = await propose({ summary: 'x'.repeat(1500), cause_note: 'y'.repeat(400), recheck_at: key.now - 3600,
    side_findings: [0, 1, 2].map(() => ({ summary: 'z'.repeat(400), evidence_ids: [] })),
    effects: [effect('capture_payments', ten)], asks: ten.map(order_id => ({ order_id, reason: 'r'.repeat(200) })) });
  assert.match(worst.note, /^This proposal breaks 27 rules; the first \d+ are named below, as many as fit\./);
  const shown = Number(/the first (\d+)/.exec(worst.note)[1]);
  assert.ok(shown >= 10 && shown < 27, `${shown} shown`);
  assert.equal(worst.error.fields.length, shown);
  assert.equal(worst.error.fields[0], 'summary');
  sim.close();
});

test('a notice prices nothing, even on orders a capture would recover, and a rollback (06d) already validates', async () => {
  const { key, sim, propose } = open(caseOf('late_authorization'));
  const notice = await propose({ cause: 'upi_outage', effects: [effect('notify', key.recoverable_orders, { template: 'payment_retry' })] });
  assert.deepEqual(notice.result.recoverable, { orders: 0, inr: 0 });
  assert.equal(notice.result.kind_of_action, 'notify_customers');
  const [deploy] = (await sim.backend.listDeploys({ per_page: 1, offset: 0 })).body;
  const rollback = await propose({ cause: 'bad_deploy', effects: [effect('rollback_deploy', [], { deploy_id: deploy.id })] });
  assert.deepEqual([rollback.result.kind_of_action, rollback.result.recoverable.inr], ['roll_back_deploy', 0]);
  sim.close();
});

test('the cause names are 8 plus other, and cover every cause the world injects', () => {
  assert.equal(CAUSE_NAMES.length, 8);
  assert.ok(CAUSE_NAMES.includes('none'));
  for (const kind of CAUSE_KINDS) assert.ok(CAUSE_NAMES.includes(kind), kind);
  assert.deepEqual(PROPOSE_TOOLS[0].schema.properties.cause.enum, [...CAUSE_NAMES, 'other']);
  // Every name has its expected kind here before a world injects it, so a cause landing (06c-06d) cannot turn main red.
  assert.deepEqual(Object.keys(KIND_OF).sort(), [...CAUSE_NAMES].sort());
});

test('a refusal may echo the called tool\'s own argument words, but only as whole words', async () => {
  const own = { ownWords: ['cause', 'outage', 'ok'] };
  assert.deepEqual(scanForVerdicts({ error: { field: 'cause' }, note: 'cause must be one of none, outage.' }, own), []);
  assert.ok(scanForVerdicts({ note: 'The grid is broken.' }, own).length > 0, 'ok does not hide inside broken');
  assert.ok(scanForVerdicts({ note: 'An outage_window.' }, own).length > 0, 'only the whole word is cut');
  // Through the toolset: the cause enum refusal passes the lint, and names the causes the schema already shows.
  const { sim, propose } = open(caseOf('none'));
  const { error, note } = await propose({ cause: 'glitch' });
  assert.equal(error.field, 'cause');
  assert.match(note, /outage/);
  sim.close();
});

test('a shape error is refused before any order is read, so a long bad list costs no backend reads', async () => {
  const { key, sim } = open(caseOf('plugin_670'));
  let reads = 0;
  const backend = { ...sim.backend, wcGetOrder: (...a) => { reads += 1; return sim.backend.wcGetOrder(...a); } };
  const { error } = await TOOLSET.call('propose', proposal({ summary: 'x'.repeat(1001), effects: [effect('capture_payments', key.affected_orders)] }), { backend });
  assert.equal(error.field, 'summary');
  assert.equal(reads, 0);
  await TOOLSET.call('propose', proposal(oracle(key, key.affected_orders)), { backend });
  assert.equal(reads, key.affected_orders.length, 'a valid one reads each order once');
  sim.close();
});

test('the own-word allowance covers a refusal only: a result or success note naming a cause is still flagged', async () => {
  const { sim } = open(caseOf('none'));
  const schema = { type: 'object', properties: { cause: { type: 'string', enum: ['outage'] } }, required: ['cause'], additionalProperties: false };
  const tool = (name, envelope) => defineTool({ name, description: 'A test tool.', schema, handler: async () => envelope });
  const toolset = createToolset([tool('refuses', fail({ code: 'BAD_REQUEST_ERROR', field: 'cause' }, 'cause outage is not allowed here.')),
    tool('answers', ok({ n: 1 }, 'Recorded the outage.'))]);
  assert.equal((await toolset.call('refuses', { cause: 'outage' }, { backend: sim.backend })).error.field, 'cause');
  await assert.rejects(toolset.call('answers', { cause: 'outage' }, { backend: sim.backend }), /answers: verdict: \$\.note/);
  sim.close();
});
