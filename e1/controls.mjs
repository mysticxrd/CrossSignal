// Ticket 18d (section 5 decision 9): the two controls a person holds over execution. A stop is the merchant's, for
// one case's proposal (its run, or the run that run restarts); the global switch is the operator's, for every proposal. The executor reads both before
// every operation, and the approval reads both before a yes. `read()` answers { stop, switch }, two booleans; a field
// that is anything else is that control unreadable, a read that throws is both unreadable, and unreadable means stop.
import { stat as fsStat } from 'node:fs/promises';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';

// A caller that passes no controls is a programming error, so it throws before anything is written: it must not be
// logged as a switch nobody touched.
export function requireControls(controls) {
  requireThat(typeof controls?.read === 'function', 'controls: execute, resume and decide need controls (NO_CONTROLS for an eval)');
}

// Each control as read: true (on), false (off) or null (unreadable). The approval names the one that failed.
export async function readEach(controls) {
  let state;
  try { state = await controls.read(); } catch { return { switch: null, stop: null }; }
  const each = value => (typeof value === 'boolean' ? value : null);
  return { switch: each(state?.switch), stop: each(state?.stop) };
}

// What the executor acts on: { halt: null } to go on, or { halt: 'stop' | 'switch' | 'unreadable' }. The switch is
// named first when it is on: it is the wider control, and it halts whatever the stop says.
export async function readControls(controls) {
  const each = await readEach(controls);
  return { halt: each.switch ? 'switch' : each.switch === null || each.stop === null ? 'unreadable' : each.stop ? 'stop' : null };
}

const RUN_ID = /^[\w-]+$/;
// Controls kept as files in `dir`: the switch is on while `dir/switch` exists, a run's stop while `dir/stop-<run id>`
// does. `header` is the run log's header. A restarted run (ticket 16) gets a new run id, and a merchant may have
// named either, so its stop is on while the stop of its own id or of the run it restarts (`restart_of`) exists. A file
// that is absent is off; any other error (permissions, a broken disk) makes that control unreadable, and so does a
// `dir` that is missing or not a directory: a mistyped or unmounted path must not read as every control off. `stat`
// is replaced only by tests.
export function fileControls(dir, header, { stat = fsStat } = {}) {
  requireThat(header !== null && typeof header === 'object', 'controls: fileControls takes the run log header, not a run id');
  const ids = [header.run_id, ...(header.restart_of ? [header.restart_of.run_id] : [])];
  for (const id of ids) requireThat(typeof id === 'string' && RUN_ID.test(id), `controls: bad run id ${id}`);
  const on = async name => {
    try { await stat(join(dir, name)); return true; } catch (error) {
      if (error.code === 'ENOENT') return false;
      return null;
    }
  };
  // On if any of its files is on; else unreadable if any read failed; else off.
  const any = values => (values.includes(true) ? true : values.includes(null) ? null : false);
  const present = async () => {
    try { return (await stat(dir)).isDirectory(); } catch { return false; }
  };
  return Object.freeze({ read: async () => (!(await present()) ? { switch: null, stop: null } : {
    switch: await on('switch'),
    stop: any(await Promise.all(ids.map(id => on(`stop-${id}`)))),
  }) });
}

// An eval run's controls: no merchant or operator stands behind a simulated case, and a report must not depend on a
// file on the machine that ran it, so nothing is ever stopped.
export const NO_CONTROLS = Object.freeze({ read: async () => ({ stop: false, switch: false }) });
