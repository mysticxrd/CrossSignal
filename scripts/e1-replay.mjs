import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { codeCard } from '../e1/code-provider.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { loadPriceCard } from '../e1/price-card.mjs';
import { harnessVersion } from '../e1/batch.mjs';
import { OUTPUT_LIMITS } from '../e1/loop.mjs';
import { AGENT_PROMPTS, PROMPT_V3, toolsetOf } from '../e1/prompt.mjs';
import { readRecording, replayRecording } from '../e1/replay.mjs';
import { checkRecordedWorld } from '../e1/replay-world.mjs';
import { sha256 } from '../e1/run-log.mjs';
import { keysPath } from './run-e1-world-report.mjs';

export const batchSystem = method => `No model: the turns are code, the ${method} policy (e1/checklist.mjs, scripts/verify-e1.mjs).`;
const fixtures = fileURLToPath(new URL('../tests/fixtures/e1-runlogs/v1/', import.meta.url));
export const logFiles = folder => readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl')).sort();
// The agent's price card (section 9 decision 1): a --live batch pins it (scripts/e1-batch.mjs).
export const LIVE_CARD = 'deepseek-v4.1-flash-1017';
// Every card a --live batch may name: the agent's, and the newer model it is compared with.
export const LIVE_CARDS = Object.freeze([LIVE_CARD, 'deepseek-v4.1-flash-1214']);

// The agent prompt a batch pinned to `harness` ran under (ticket 34): the one whose harness version it is, or else
// version 3, which then replays as harness_changed. Ticket 45C2: a pin from before it names no prompt version, and
// version 3 is the prompt those batches ran under or the closest to it, so a replay still finds the first turn that
// differs; it was the current prompt until version 4.
export const agentPromptFor = harness => AGENT_PROMPTS.find(system => harnessVersion({ system }) === harness) ?? PROMPT_V3;

// The card and system prompt a pinned batch replays with: the agent's (ticket 33c), the one its pin names (ticket
// 45C2) or else agentPromptFor's, or a code policy's; null for any other card, whose turns could not be rebuilt.
function replayable({ card, harness_version: harness, prompt_version: version }) {
  if (LIVE_CARDS.includes(card?.id)) {
    return { card: loadPriceCard(card.id), system: AGENT_PROMPTS.find(system => sha256(system) === version) ?? agentPromptFor(harness) };
  }
  const method = /^code-(.+)$/.exec(card?.id ?? '')?.[1];
  return method ? { card: codeCard(method), system: batchSystem(method) } : null;
}

export async function checkLog(path, { fixedTime = false } = {}) {
  const recording = readRecording(path), header = recording.events[0];
  const pin = join(dirname(path), 'batch.json');
  if (!existsSync(pin)) throw new Error('unreproducible: missing batch.json with original price card and versions');
  const batch = JSON.parse(readFileSync(pin, 'utf8')), known = replayable(batch);
  const c = JSON.parse(readFileSync(keysPath, 'utf8')).cases.find(c => c.id === header.case_id);
  if (header.world !== 'simulated' || !c || batch.batch !== header.batch || !batch.cases?.includes(c.id) ||
    batch.world_version !== c.key.world_version || header.world_version !== batch.world_version ||
    header.harness_version !== batch.harness_version || !known || canonicalJson(known.card) !== canonicalJson(batch.card))
    throw new Error(`unreproducible: ${header.run_id} missing or incompatible case, version or provider card`);
  // A pin that names no output limit ran at 8,192 tokens, the only one there was.
  const caps = OUTPUT_LIMITS[batch.output_limit ?? 8192];
  if (!caps) throw new Error(`unreproducible: ${header.run_id} ran under an unknown output limit, ${batch.output_limit}`);
  const spec = { ...c.spec, rows: loadDaily() };
  delete spec.from;
  const world = buildCase(spec), rebuild = fix => buildCase({ ...spec, fix });
  if (world.hash !== c.key.world_hash || world.version.id !== header.world_version)
    throw new Error(`replay_mismatch: ${header.run_id} seq 0 regenerated world differs from ${c.id}'s pinned world`);
  const result = await replayRecording(recording, { world, key: c.key, rebuild, card: batch.card, effort: batch.effort, caps, system: known.system, fixedTime });
  if (result.status !== 'reproduced') await checkRecordedWorld(recording.events, world, c.key, toolsetOf(known.system).toolset);
  return result;
}

export async function checkFixtures() {
  for (const file of ['proposed.jsonl', 'no-action.jsonl']) {
    const result = await checkLog(join(fixtures, file), { fixedTime: true });
    if (result.status === 'unreproducible') throw new Error(`unreproducible fixture: ${file}: ${result.detail}`);
    console.log(`replay ${file}: ${result.status} ${result.detail ?? result.head}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--check') throw new Error('usage: e1:replay -- --check <run.jsonl>');
    const path = resolve(process.argv[3]);
    const result = await checkLog(path, { fixedTime: dirname(path) === resolve(fixtures) });
    console.log(`${result.status} ${result.detail ?? result.head}`);
    if (result.status === 'unreproducible') process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
