// Ticket 01 of e1-mistake-types: the outlier report over every saved E1 model call (e1/calls.mjs).
//   node scripts/e1-calls.mjs [dir ...] [--cap component=tokens ...] [--json]
// Reads run logs, judge files and probe answers under each dir (default outputs/e1-runlogs and outputs/e1-judge) and
// prints files read against files found, per-component counts and every flag. It sends nothing and writes nothing.
// The agent's cap comes from each batch's own batch.json. --cap reads calls sent under another output cap than the code's
// now (e.g. --cap judge=32768).
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { flag, readCalls, renderReport } from '../e1/calls.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

export function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true,
    options: { cap: { type: 'string', multiple: true }, json: { type: 'boolean' } } });
  const caps = {};
  for (const pair of values.cap ?? []) {
    const [component, tokens] = pair.split('=');
    if (!component || !/^\d+$/.test(tokens ?? '')) throw new Error(`--cap takes component=tokens, got ${pair}`);
    caps[component] = Number(tokens);
  }
  const dirs = positionals.length ? positionals.map(d => resolve(d))
    : ['outputs/e1-runlogs', 'outputs/e1-judge'].map(d => join(root, d)).filter(existsSync);
  for (const dir of dirs) if (!existsSync(dir)) throw new Error(`no such folder: ${dir}`);
  const read = readCalls(dirs, caps), flags = flag(read.calls, read.runs);
  return values.json ? [JSON.stringify({ files: read.files, skipped: read.skipped, flags }, null, 2)] : [renderReport(read, flags)];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2)).forEach(line => console.log(line));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
