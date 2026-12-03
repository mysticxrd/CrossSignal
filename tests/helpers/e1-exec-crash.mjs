// Approves the capture proposal in `dir`, then executes it and stops dead at the `nth` capture (1-based): with
// `after`, once the simulator has journalled it and before it replies (a lost acknowledgement); with `before`, after
// its op_intent is on disk and before the backend is called. It says `stopped` on stdout and blocks until the test
// kills it; `finished` means the kill came too late.
import { writeSync } from 'node:fs';
import { execute } from '../../e1/executor.mjs';
import { approvedRun, openSim } from './e1-exec-case.mjs';

const [dir, nthText, when] = process.argv.slice(2);
const nth = Number(nthText);
const block = () => { writeSync(1, 'stopped\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20_000); };
let journaled = 0;
const sim = openSim(dir, { onJournaled: () => { journaled += 1; if (when === 'after' && journaled === nth) block(); } });
const { log, proposal, events } = await approvedRun(dir, { sim });
let calls = 0;
const backend = { ...sim.backend, capturePayment: async args => {
  calls += 1;
  if (when === 'before' && calls === nth) block();
  return sim.backend.capturePayment(args);
} };
await execute({ log, events: events(), proposal, backend });
writeSync(1, 'finished\n');
