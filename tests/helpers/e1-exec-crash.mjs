// Approves the `capture` proposal (capture and mark-paid, as `money` is, or `full`, the whole oracle) in `dir`, then executes it and stops dead at
// the `nth` write (1-based): with `after`, once the simulator has journalled it and before it replies (a lost
// acknowledgement); with `before`, after its op_intent is on disk and before the backend is called. The world
// snapshot is kept beside the run log, and anchored in it, before execution starts, as every execution keeps it. It says
// `stopped` on stdout and blocks until the test kills it; `finished` means the kill came too late.
import { writeSync } from 'node:fs';
import { execute } from '../../e1/executor.mjs';
import { keepSnapshot, snapshotWorld } from '../../e1/verifier.mjs';
import { approvedRun, captureCase, openSim } from './e1-exec-case.mjs';
import { NO_CONTROLS } from '../../e1/controls.mjs';

const [dir, nthText, when, which = 'capture'] = process.argv.slice(2);
const nth = Number(nthText);
const block = () => { writeSync(1, 'stopped\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20_000); };
let journaled = 0;
const sim = openSim(dir, { onJournaled: () => { journaled += 1; if (when === 'after' && journaled === nth) block(); } });
const { log, proposal, events } = await approvedRun(dir, { sim, proposal: captureCase()[{ capture: 'proposal', money: 'money', full: 'full' }[which]] });
let calls = 0;
const counted = method => async (...args) => {
  calls += 1;
  if (when === 'before' && calls === nth) block();
  return sim.backend[method](...args);
};
const backend = { ...sim.backend, capturePayment: counted('capturePayment'), wcUpdateOrder: counted('wcUpdateOrder') };
keepSnapshot(log, await snapshotWorld(sim.backend, { stateHash: sim.stateHash }), events());
await execute({ controls: NO_CONTROLS, log, events: events(), proposal, backend });
writeSync(1, 'finished\n');
