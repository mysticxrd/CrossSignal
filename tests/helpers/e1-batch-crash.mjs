// Ticket 20b: a stub-provider batch (stubBatch) in its own process, stopped dead mid-batch for killedWhen. Args: dir,
// lock path, ledger path, case count (cases whose oracle acts, devCases), `send` or `write`, n. With `send` it stops at the nth send of the batch, after the
// send's reservation and its intent are on disk and before the stub answers; with `write`, once the simulator has
// journalled the nth write of the batch (an executor operation, after its run's approval) and before it replies. It
// says `stopped` on stdout and blocks until killed; `finished` means the kill came too late.
import { writeSync } from 'node:fs';
import { devCases, stubBatch } from './e1-batch-case.mjs';

const [dir, lockPath, ledger, count, mode, nthText] = process.argv.slice(2);
const nth = Number(nthText);
const block = () => { writeSync(1, 'stopped\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20_000); };
let sends = 0, writes = 0;
await stubBatch({ cases: devCases(Number(count), { acting: true }), dir, lockPath, ledger,
  fetchWrap: fetchImpl => async (...args) => { sends += 1; if (mode === 'send' && sends === nth) block(); return fetchImpl(...args); },
  onJournaled: () => { writes += 1; if (mode === 'write' && writes === nth) block(); } });
writeSync(1, 'finished\n');
