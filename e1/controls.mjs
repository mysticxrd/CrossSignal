// Ticket 18d (section 5 decision 9): the two controls a person holds over execution. A stop is the merchant's, for
// one proposal (one run); the global switch is the operator's, for every proposal. The executor reads both before
// every operation and the approval reads the switch before a yes. `read()` answers { stop, switch }, two booleans;
// anything else, or a read that throws, is unreadable, and unreadable means stop.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';

// A caller that passes no controls is a programming error, so it throws before anything is written: it must not be
// logged as a switch nobody touched.
export function requireControls(controls) {
  requireThat(typeof controls?.read === 'function', 'controls: execute, resume and decide need controls (NO_CONTROLS for an eval)');
}

// What the executor and the approval act on: { halt: null } to go on, or { halt: 'stop' | 'switch' | 'unreadable' }.
// The switch is named first when both are on: it is the wider control.
export async function readControls(controls) {
  let state;
  try { state = await controls.read(); } catch { return { halt: 'unreadable' }; }
  if (typeof state?.stop !== 'boolean' || typeof state?.switch !== 'boolean') return { halt: 'unreadable' };
  return { halt: state.switch ? 'switch' : state.stop ? 'stop' : null };
}

// Controls kept as files in `dir`: the switch is on while `dir/switch` exists, a run's stop while `dir/stop-<run_id>`
// does. A file that is absent is off; any other error (permissions, a broken disk) makes the read throw.
export function fileControls(dir, runId) {
  requireThat(typeof runId === 'string' && /^[\w-]+$/.test(runId), `controls: bad run id ${runId}`);
  const on = async name => {
    try { await stat(join(dir, name)); return true; } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  };
  return Object.freeze({ read: async () => ({ switch: await on('switch'), stop: await on(`stop-${runId}`) }) });
}

// An eval run's controls: no merchant or operator stands behind a simulated case, and a report must not depend on a
// file on the machine that ran it, so nothing is ever stopped.
export const NO_CONTROLS = Object.freeze({ read: async () => ({ stop: false, switch: false }) });
