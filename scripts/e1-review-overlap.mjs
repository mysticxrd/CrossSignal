import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoveryQueue } from '../e1/discovery.mjs';
import { reviewOverlap } from '../e1/review-overlap.mjs';

// Freeze only on explicit owner instruction. Keep the printed commitment
// separately for verification. Neither mode prints the seed or membership.
export function main(args, {
  folder = fileURLToPath(new URL('../outputs/e1-runlogs/dev-2/', import.meta.url)),
  root = join(homedir(), '.crosssignal', 'review-overlap'),
} = {}) {
  const [mode, expected] = args;
  if (args.length !== 2 || !['--freeze', '--verify'].includes(mode) || !/^[a-f0-9]{64}$/.test(expected))
    throw Error('usage: node scripts/e1-review-overlap.mjs --freeze <dev-2 cohort digest> | --verify <commitment>');
  const request = mode === '--freeze' ? { freeze: expected } : { verify: expected };
  return reviewOverlap(discoveryQueue(folder, 'dev-2'), root, request).commitment;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(main(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
