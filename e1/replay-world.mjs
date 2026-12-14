// Re-grading follows the recorded calls even when a different harness would have taken a different path. Each call is
// run again on `toolset`, the one the run's prompt runs with (ticket 45C2: version 4's propose takes claims, which
// version 3's refuses); it has no default, so no caller falls back to version 3 unnoticed.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { pricedProposal } from './approval.mjs';
import { openCaseClock } from './clock.mjs';
import { gapAt } from './finish.mjs';
import { sha256 } from './run-log.mjs';
import { judgeShortening } from './shorten.mjs';
import { openSimulator } from './simulator.mjs';
import { ist } from './tools/core.mjs';

export async function checkRecordedWorld(events, world, key, toolset) {
  requireThat(typeof toolset?.call === 'function', 'checkRecordedWorld: give the toolset the run ran with');
  if (events[0].world_version !== world.version.id)
    throw Object.assign(new Error(`unreproducible: world version ${events[0].world_version}`), { code: 'unreproducible' });
  const clock = openCaseClock({ world, now: key.now }), dir = mkdtempSync(join(tmpdir(), 'e1-world-check-'));
  let sim;
  function check(event, field, value) {
    if (!isDeepStrictEqual(event[field], value)) {
      const message = `replay_mismatch: ${events[0].run_id} seq ${event.seq} ${event.type}.${field}`;
      throw Object.assign(new Error(message), { code: 'replay_mismatch' });
    }
  }
  // Ticket 40: an accepted shortening proposed the shortener's reply in place of the agent's summary. Code's verdict is
  // rerun on the logged reply, so the check proposes what the loop proposed, and only if the rule held.
  function argumentsOf(outcome, intent) {
    const args = JSON.parse(intent.arguments);
    if (!outcome.shortening?.accepted) return args;
    const reply = events.find(e => e.type === 'send_outcome' && e.intent === outcome.shortening.sends.at(-1));
    const judged = judgeShortening(args.summary, reply?.response?.choices?.[0]?.message?.content);
    check(outcome, 'shortening', { ...outcome.shortening, accepted: judged.accepted, final_chars: judged.length, dropped: judged.dropped });
    return { ...args, summary: judged.text };
  }
  try {
    sim = openSimulator({ world, clock: clock.now, journal: join(dir, 'replay.sim.jsonl') });
    const { backend } = sim;
    for (const event of events) {
      if (event.type === 'call_intent') {
        check(event, 'clock', clock.now());
        check(event, 'state', sim.stateHash());
      } else if (event.type === 'call_outcome') {
        if (event.result !== undefined) check(event, 'result_sha256', sha256(event.result));
        // The archived harness supplied calls_left. The full stub replay checks its counting rule.
        if (event.ran) {
          const intent = events[event.intent];
          let envelope;
          const args = argumentsOf(event, intent);
          try { envelope = await toolset.call(intent.tool, args, { clock, backend }); }
          catch (error) { check(event, 'harness_error', error.message); }
          if (envelope) {
            let callsLeft;
            try { callsLeft = JSON.parse(event.result).calls_left; } catch { /* a missing or malformed result differs below */ }
            const result = JSON.stringify({ ...envelope, as_of: ist(clock.now()), calls_left: callsLeft });
            check(event, 'result_sha256', sha256(result));
            check(event, 'result', result);
          }
        }
        check(event, 'clock', clock.now());
        if (!event.harness_error) check(event, 'state', sim.stateHash());
      } else if (event.type === 'priced_proposal') {
        const proposal = events.find(e => e.type === 'proposal');
        const actual = await pricedProposal(proposal.arguments, { backend, gapPaise: gapAt(world, key.now) });
        const expected = { ...actual, seq: event.seq, prev: event.prev, type: event.type };
        for (const field of new Set([...Object.keys(event), ...Object.keys(expected)])) check(event, field, expected[field]);
      }
    }
  } finally {
    sim?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
