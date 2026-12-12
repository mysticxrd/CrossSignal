// node scripts/e1-discovery.mjs dev-2 [--from <batch folder>] [--json]
// Reads a local development batch without running or grading it. --json includes the ordered blind IDs.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NAME } from '../e1/batch.mjs';
import { discoveryQueue } from '../e1/discovery.mjs';

const root = fileURLToPath(new URL('../outputs/e1-runlogs/', import.meta.url));

export function main(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: { from: { type: 'string' }, json: { type: 'boolean' } } });
  const [batch] = positionals;
  if (positionals.length !== 1 || !NAME.test(batch))
    throw new Error('usage: node scripts/e1-discovery.mjs <batch> [--from <batch folder>] [--json]');
  const { queue: q } = discoveryQueue(values.from ? resolve(values.from) : resolve(root, batch), batch);
  if (values.json) return JSON.stringify(q, null, 2);
  return [
    `Planned runs ${q.planned} · Proposals ${q.proposals.length} · Cases with proposals ${q.cases_with_proposals}`,
    `No proposal ${q.no_proposal.length} · Exhausted restarts ${q.exhausted.length}`,
    `Incomplete ${q.incomplete.length} · Unreadable ${q.unreadable.length}`,
    `Unassigned files ${q.unassigned_files} · Duplicate files ${q.duplicate_files}`,
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(main(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
