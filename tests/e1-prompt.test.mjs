// Ticket 33a: the agent's prompt, rung 0; ticket 34: prompt version 2; ticket 36: prompt version 3.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { harnessVersion } from '../e1/batch.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { loadPriceCard, reserveMicros } from '../e1/price-card.mjs';
import { AGENT_PROMPT, AGENT_PROMPTS, BLIND_PROMPT, CAUSE_LINES, EFFECT_LINES, PROMPT_V3, PROMPT_VERSION, PROPOSE_LIMITS, WAIT_RESERVE, aimFor, toolsetOf } from '../e1/prompt.mjs';
import { e1Request } from '../e1/request.mjs';
import { sha256 } from '../e1/run-log.mjs';
import { ist } from '../e1/tools/core.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { scanForLeaks } from '../e1/tools/leaks.mjs';
import { EFFECT_TYPES } from '../e1/tools/pricing.mjs';
import { CAUSE_NAMES, TEMPLATES } from '../e1/tools/propose.mjs';
import { agentPromptFor, batchSystem } from '../scripts/e1-replay.mjs';
import { methods } from '../scripts/verify-e1.mjs';

const keys = JSON.parse(readFileSync(new URL('../e1/development-keys.json', import.meta.url), 'utf8')).cases;
const lines = AGENT_PROMPT.split('\n');

test('the leak scanner finds nothing, and no word names the build, judging, a symptom or how often', () => {
  for (const { key } of keys) assert.deepEqual(scanForLeaks({ system: AGENT_PROMPT }, { now: key.now }), [], key.case_id);
  const banned = /lookalike|decoy|simulat|\beval|grad(e|ed|er|es|ing)\b|judg|oracle|verif|scor(e|ed|ing)|benchmark|answer|expected|\btests?\b|\bcases?\b|seed|held.?out|fixture|often|frequen|usually|typical|rarely|common|likely|symptom|sign of|look for|check (the|whether)|before (you )?propos|enough evidence|when (you are )?(sure|ready)/i;
  assert.equal(AGENT_PROMPT.match(banned), null);
});

// The effect names themselves pair with some causes (enable_webhook, update_plugin, rollback_deploy); the propose
// schema the model reads already lists both enums. What this checks is narrower: no cause line names an effect and no
// effect line names a cause, so the prompt adds no pairing of its own.
test('every cause name, effect and template is listed once, and no cause line names an effect or effect line a cause', () => {
  for (const name of CAUSE_NAMES) assert.equal(lines.filter(l => l.startsWith(`- ${name}: `)).length, 1, name);
  assert.equal(lines.filter(l => l.startsWith('- other: ')).length, 1);
  for (const type of EFFECT_TYPES) assert.equal(lines.filter(l => l.startsWith(`- ${type}: `)).length, 1, type);
  for (const template of TEMPLATES) assert.ok(EFFECT_LINES.notify.includes(template), template);
  assert.deepEqual(Object.keys(CAUSE_LINES), [...CAUSE_NAMES]);
  assert.deepEqual(Object.keys(EFFECT_LINES), [...EFFECT_TYPES]);
  for (const line of Object.values(CAUSE_LINES)) for (const type of EFFECT_TYPES) assert.ok(!line.includes(type), `${type} in a cause line`);
  for (const line of Object.values(EFFECT_LINES)) for (const name of CAUSE_NAMES) assert.ok(!line.includes(name), `${name} in an effect line`);
});

test('the prompt holds no case, and its world facts and limits come from the world version and the loop', () => {
  for (const { key } of keys) {
    for (const value of [key.case_id, String(key.now), ist(key.now), key.world_hash]) assert.ok(!AGENT_PROMPT.includes(value), `${key.case_id}: ${value}`);
  }
  assert.ok(AGENT_PROMPT.includes('Sale week ran from 2026-11-23 to 2026-11-30'));
  assert.ok(AGENT_PROMPT.includes('India Standard Time (UTC+05:30)'));
  assert.ok(AGENT_PROMPT.includes('fell at least 25% below the same 24 hours 7 days earlier'));
  assert.ok(AGENT_PROMPT.includes('You have 30 calls') && AGENT_PROMPT.includes('up to 5 read calls') && AGENT_PROMPT.includes('after 2 refused proposes'));
});

test('the prompt version is its hash and moves the harness version off every code policy\'s', () => {
  assert.equal(PROMPT_VERSION, sha256(AGENT_PROMPT));
  const agent = harnessVersion({ system: AGENT_PROMPT });
  for (const method of Object.keys(methods({}))) assert.notEqual(agent, harnessVersion({ system: batchSystem(method) }));
});

test('the first send, prompt and 21 tools and trigger, sits far under the send cap and its reservation under the run cap', () => {
  const card = loadPriceCard('deepseek-v4.1-flash-1017');
  const tools = toolsetOf(AGENT_PROMPT).toolset.definitions.map(({ name, description, schema }) => ({ type: 'function', function: { name, description, strict: true, parameters: schema } }));
  assert.equal(tools.length, 21);
  const body = e1Request({ card, system: AGENT_PROMPT, tools, trigger: { alert: 'store_revenue_dip', now: ist(keys[0].key.now) }, history: [] });
  const bytes = Buffer.byteLength(JSON.stringify(body)), micros = reserveMicros(card, bytes, LOOP_CAPS.output_tokens);
  assert.ok(bytes < LOOP_CAPS.send_bytes / 5, `${bytes} bytes`);
  assert.ok(micros < LOOP_CAPS.run_micros / 20, `${micros} micros`);
});

// Ticket 34. The prompt states propose's text limits without the toolset's source changing, so these pin its numbers
// to what the tool does: each field at its limit is accepted, and one character more is refused.
// A backend that answers only the clock and throws on any read proves the length rule ran before one.
test('each text limit the prompt states is the one the propose tool refuses past, and its aim sits under it', async () => {
  const now = keys[0].key.now;
  const backend = new Proxy({}, { get: (_, name) => {
    if (name === 'now') return async () => now;
    throw new Error(`no read expected: ${String(name)}`);
  } });
  const base = { cause: 'other', cause_note: null, summary: 'x', evidence_ids: [], effects: [], recheck_at: null, side_findings: [], asks: [] };
  const fields = {
    summary: n => ({ summary: 'x'.repeat(n) }),
    cause_note: n => ({ cause_note: 'x'.repeat(n) }),
    side_summary: n => ({ side_findings: [{ summary: 'x'.repeat(n), evidence_ids: [] }] }),
  };
  for (const [field, at] of Object.entries(fields)) {
    const limit = PROPOSE_LIMITS[field];
    const over = await TOOLSET.call('propose', { ...base, ...at(limit + 1) }, { backend });
    assert.match(over.note, new RegExp(`is ${limit + 1} characters, 1 over its limit of ${limit}\\.`), field);
    assert.equal((await TOOLSET.call('propose', { ...base, ...at(limit) }, { backend })).error, undefined, `${field} at its limit`);
  }
  // An ask is looked up after the length rule, so its limit is checked from the refusal alone.
  const ask = n => ({ asks: [{ order_id: 1, reason: 'x'.repeat(n) }] });
  assert.match((await TOOLSET.call('propose', { ...base, ...ask(PROPOSE_LIMITS.reason + 1) }, { backend })).note, new RegExp(`1 over its limit of ${PROPOSE_LIMITS.reason}\\.`));
  await assert.rejects(TOOLSET.call('propose', { ...base, ...ask(PROPOSE_LIMITS.reason) }, { backend }), /no read expected/);
  for (const limit of Object.values(PROPOSE_LIMITS)) {
    assert.ok(AGENT_PROMPT.includes(`at most ${limit.toLocaleString('en-US')} characters, aim for ${aimFor(limit)}`), `limit ${limit}`);
    // Batch 1's worst overrun of a stated limit was 31%; the aim leaves room for it.
    assert.ok(aimFor(limit) * 1.31 < limit, `aim for ${limit}`);
  }
});

test('the prompt keeps calls for a wait, none for propose, and states the executor\'s capture refusal', () => {
  assert.equal(WAIT_RESERVE, LOOP_CAPS.reads_per_turn + 1);
  assert.ok(AGENT_PROMPT.includes(`keep at least ${WAIT_RESERVE} calls for it: the wait, then one reply of up to ${LOOP_CAPS.reads_per_turn} reads`));
  assert.ok(AGENT_PROMPT.includes('the only call allowed is propose, so no call need be kept for it'));
  assert.ok(AGENT_PROMPT.includes('A refusal names only the first field that breaks a rule'));
  assert.ok(EFFECT_LINES.capture_payments.includes('a capture it makes on an order this proposal\'s mark_orders_paid does not move to processing'));
  assert.ok(EFFECT_LINES.mark_orders_paid.includes('leaves an order already processing as it is; an order it moves needs its payment captured'));
});

// Ticket 36. The alert's window is a fact about the alert; the line names no record, tool or time to read.
test('the alert paragraph says the alert does not date the change', () => {
  const heading = lines.indexOf('The alert');
  assert.ok(heading >= 0, 'no "The alert" heading');
  assert.ok(lines[heading + 1].includes('The alert looks at those 24 hours only; it does not say when the change began.'));
  assert.equal(AGENT_PROMPT.split('does not say when the change began').length, 2);
});

test('a replay finds the prompt its batch pinned: the one whose harness matches, version 3 otherwise', () => {
  const v1 = JSON.parse(readFileSync(new URL('../e1/prompt-v1.json', import.meta.url), 'utf8'));
  assert.deepEqual(AGENT_PROMPTS, [AGENT_PROMPT, PROMPT_V3, v1.text, BLIND_PROMPT]);
  assert.notEqual(PROMPT_VERSION, v1.prompt_version);
  assert.equal(sha256(v1.text), v1.prompt_version);
  // The harness version dev-1's batch.json pins. Ticket 38's new kind of action moved the toolset, so version 1 no
  // longer rebuilds it: dev-1's logs replay as harness_changed whatever the prompt, and reproduce at 7a88682.
  assert.notEqual(harnessVersion({ system: v1.text }), v1.harness_version);
  // Ticket 45C2: version 3 was the current prompt until version 4, so a pin before it still falls back to version 3.
  assert.equal(agentPromptFor(v1.harness_version), PROMPT_V3);
  assert.equal(agentPromptFor(harnessVersion({ system: AGENT_PROMPT })), AGENT_PROMPT);
  assert.equal(agentPromptFor(harnessVersion({ system: PROMPT_V3 })), PROMPT_V3);
  assert.equal(agentPromptFor('0'.repeat(64)), PROMPT_V3);
});
