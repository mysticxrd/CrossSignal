// node scripts/e1-phase-2.mjs [--from <dev-2 run log folder>] [--open <fingerprint>]
// Checks the owner's private Phase 2 files, read-only, and prints counts and a fingerprint. Passing that fingerprint back
// with --open starts the review panel on this computer. Only the owner's clicks there reveal or save anything.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { discoveryQueue } from '../e1/discovery.mjs';
import { openPhase2, privateFiles } from '../e1/phase-2-check.mjs';
import { servePhase2 } from '../e1/phase-2-panel.mjs';

const logs = fileURLToPath(new URL('../outputs/e1-runlogs/dev-2/', import.meta.url));
const options = args => parseArgs({ args, options: { from: { type: 'string' }, open: { type: 'string' } } }).values;
const queue = folder => discoveryQueue(folder, 'dev-2');

function check(args, { files = privateFiles(), discover = queue }) {
  const { from, open } = options(args), phase = openPhase2(() => discover(resolve(from ?? logs)), files), { summary: s } = phase;
  return { files, open, phase, text: [
    `${s.pairs} investigations match · ${s.reviews} of your reviews locked · AI review A complete`,
    `Revealed ${s.revealed} · final judgments ${s.final} · outcomes unopened`,
    `Sheet: ${s.answers} answers and ${s.findings} findings fit the panel · left out: ${s.leftOut.join(', ') || 'none'}`,
  ].join('\n') };
}

export function main(args, given = {}) {
  const { phase, text } = check(args, given);
  phase.close();
  return `${text}\nFingerprint ${phase.fingerprint}\nRead only. Nothing was changed.`;
}

export async function openPanel(args, { port, ...given } = {}) {
  const { files, open, phase, text } = check(args, given);
  if (open !== phase.fingerprint) {
    phase.close();
    throw Error('That is not the fingerprint of these files. Nothing was opened. Run the check again without --open and read its counts first.');
  }
  const { server, url } = await servePhase2(phase, files, port);
  return { server, url, text: `${text}\nPanel open at ${url}. Ctrl+C stops it. What you saved stays saved.` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (options(args).open === undefined) console.log(main(args));
    else {
      const { server, text } = await openPanel(args);
      console.log(text);
      process.once('SIGINT', () => {
        server.closeAllConnections();
        server.close();
      });
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
