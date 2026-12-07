// Exports one batch of E1 run logs for publishing (ticket 29a): masked copies to outputs/e1-export/<batch>/ and the
// manifest to reports/e1/runlogs-<batch>.json, or nothing when anything private survives the mask. Provider keys are
// read only to be looked for in the output, never printed.
// Usage: npm run e1:export -- <batch> [--from <dir>] [--out <dir>] [--manifest <file>] [--check]
//   --check re-exports in memory and compares with the committed manifest, writing nothing.
import { existsSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportBatch, writeExport } from '../e1/export.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

export function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true,
    options: { from: { type: 'string' }, out: { type: 'string' }, manifest: { type: 'string' }, check: { type: 'boolean' } } });
  const [batch] = positionals;
  if (positionals.length !== 1 || !/^[A-Za-z0-9._-]+$/.test(batch)) throw new Error('usage: npm run e1:export -- <batch> [--from dir] [--out dir] [--manifest file] [--check]');
  const result = exportBatch(resolve(values.from ?? join(root, 'outputs/e1-runlogs', batch)), {
    secrets: [process.env.NEBIUS_API_KEY, process.env.GEMINI_API_KEY], username: userInfo().username });
  if (result.batch !== batch) throw new Error(`export_refused: the logs belong to batch ${result.batch}, not ${batch}`);
  const manifestPath = resolve(values.manifest ?? join(root, 'reports/e1', `runlogs-${result.batch}.json`));
  if (values.check) {
    if (!existsSync(manifestPath) || readFileSync(manifestPath, 'utf8') !== result.manifest) throw new Error(`${manifestPath} differs from a fresh export`);
    return [`${manifestPath}: matches a fresh export`];
  }
  return writeExport(result, { out: resolve(values.out ?? join(root, 'outputs/e1-export', result.batch)), manifestPath });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    // Values already in the environment win; a key only in .env is still looked for.
    if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
    for (const line of main(process.argv.slice(2))) console.log(line);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
