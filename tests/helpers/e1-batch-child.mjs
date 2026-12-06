// Ticket 20a: one batch runner in its own process. Args: dir, lock path, ledger path, case count, and `hold` to say
// `locked` once it holds the batch lock and wait for a line on stdin before running. Prints the result as JSON, or
// `refused <code>`.
import { once } from 'node:events';
import { devCases, oracleBatch } from './e1-batch-case.mjs';

const [dir, lockPath, ledger, count, mode] = process.argv.slice(2);
const onLocked = async () => {
  if (mode !== 'hold') return;
  process.stdout.write('locked\n');
  await once(process.stdin, 'data');
};
try {
  process.stdout.write(`${JSON.stringify(await oracleBatch({ cases: devCases(Number(count)), dir, lockPath, ledger, onLocked }))}\n`);
} catch (error) {
  if (!error.code?.startsWith('batch_')) throw error;
  process.stdout.write(`refused ${error.code}\n`);
}
process.exit(0);
