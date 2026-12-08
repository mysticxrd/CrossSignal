// Ticket 31b: `npm run e1:results -- <batch>` grades the batch's run logs (outputs/e1-runlogs/<batch>/) into the
// committed results file reports/e1/results-<batch>.json, every log bound to the committed export manifest
// reports/e1/runlogs-<batch>.json and its .ots proof (export, then export --stamp). Nothing is written on a refusal.
// Then `npm run e1:result-block` rewrites the README's block from it; `npm run lint` fails until it does.
// Usage: npm run e1:results -- <batch> [--from <dir>] [--manifest <file>] [--out <file>] [--check]
//   --check  grade again and compare with the committed results file, writing nothing
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { NAME } from '../e1/batch.mjs';
import { batchResults, renderResults } from '../e1/results.mjs';
import { checkProof } from './e1-export.mjs';
import { keysPath } from './run-e1-world-report.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'usage: npm run e1:results -- <batch> [--from dir] [--manifest file] [--out file] [--check]';

export async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    from: { type: 'string' }, manifest: { type: 'string' }, out: { type: 'string' }, check: { type: 'boolean' } } });
  const [batch] = positionals;
  if (positionals.length !== 1 || !NAME.test(batch)) throw new Error(USAGE);
  const manifestPath = resolve(values.manifest ?? join(root, 'reports/e1', `runlogs-${batch}.json`));
  const out = resolve(values.out ?? join(root, 'reports/e1', `results-${batch}.json`));
  if (!existsSync(manifestPath)) throw new Error(`results_refused: batch ${batch} has no export manifest; run npm run e1:export -- ${batch} first`);
  const manifestBytes = readFileSync(manifestPath);
  if (!existsSync(checkProof(manifestPath, manifestBytes)))
    throw new Error(`results_refused: the manifest is unstamped; run npm run e1:export -- ${batch} --stamp first`);
  const text = renderResults(await batchResults(resolve(values.from ?? join(root, 'outputs/e1-runlogs', batch)), {
    batch, keys: JSON.parse(readFileSync(keysPath, 'utf8')), rows: loadDaily(), manifest: JSON.parse(manifestBytes) }));
  if (values.check) {
    if (!existsSync(out) || readFileSync(out, 'utf8') !== text) throw new Error(`${out} differs from grading the logs again; run npm run e1:results -- ${batch}`);
    return [`${out}: matches the logs`];
  }
  // One rename, so a kill never leaves half a results file for the block to read.
  const partial = `${out}.${process.pid}.partial`;
  writeFileSync(partial, text);
  try { renameSync(partial, out); }
  finally { rmSync(partial, { force: true }); }
  return [`${out}: written`, 'Next: npm run e1:result-block, then commit both.'];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    (await main(process.argv.slice(2))).forEach(line => console.log(line));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
