// node scripts/e1-phase-2.mjs [--from <dev-2 run log folder>]
// Checks the owner's private Phase 2 files, read-only, and prints counts and a fingerprint. It opens and saves nothing.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { discoveryQueue } from '../e1/discovery.mjs';
import { openPhase2, privateFiles } from '../e1/phase-2-check.mjs';

const logs = fileURLToPath(new URL('../outputs/e1-runlogs/dev-2/', import.meta.url));

export function main(args, { files = privateFiles(), discover = folder => discoveryQueue(folder, 'dev-2') } = {}) {
  const { values } = parseArgs({ args, options: { from: { type: 'string' } } });
  const { summary: s, fingerprint, close } = openPhase2(() => discover(resolve(values.from ?? logs)), files);
  close();
  return [
    `${s.pairs} investigations match · ${s.reviews} of your reviews locked · AI review A complete`,
    `Revealed ${s.revealed} · final judgments ${s.final} · outcomes unopened`,
    `Sheet: ${s.answers} answers and ${s.findings} findings fit the panel · left out: ${s.leftOut.join(', ') || 'none'}`,
    `Fingerprint ${fingerprint}`,
    'Read only. Nothing was changed.',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(main(process.argv.slice(2))); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
