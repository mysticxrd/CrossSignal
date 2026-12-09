// Ticket 33a: the agent's prompt, rung 0.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { harnessVersion } from '../e1/batch.mjs';
import { LOOP_CAPS } from '../e1/loop.mjs';
import { loadPriceCard, reserveMicros } from '../e1/price-card.mjs';
import { AGENT_PROMPT, CAUSE_LINES, EFFECT_LINES, PROMPT_VERSION } from '../e1/prompt.mjs';
import { e1Request } from '../e1/request.mjs';
import { sha256 } from '../e1/run-log.mjs';
import { ist } from '../e1/tools/core.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { scanForLeaks } from '../e1/tools/leaks.mjs';
import { EFFECT_TYPES } from '../e1/tools/pricing.mjs';
import { CAUSE_NAMES, TEMPLATES } from '../e1/tools/propose.mjs';
import { batchSystem } from '../scripts/e1-replay.mjs';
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
  const tools = TOOLSET.definitions.map(({ name, description, schema }) => ({ type: 'function', function: { name, description, strict: true, parameters: schema } }));
  assert.equal(tools.length, 21);
  const body = e1Request({ card, system: AGENT_PROMPT, tools, trigger: { alert: 'store_revenue_dip', now: ist(keys[0].key.now) }, history: [] });
  const bytes = Buffer.byteLength(JSON.stringify(body)), micros = reserveMicros(card, bytes, LOOP_CAPS.output_tokens);
  assert.ok(bytes < LOOP_CAPS.send_bytes / 5, `${bytes} bytes`);
  assert.ok(micros < LOOP_CAPS.run_micros / 20, `${micros} micros`);
});
