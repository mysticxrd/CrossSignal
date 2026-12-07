// Ticket 22c: `npm run e1:watch -- --batch <name>` (or `--dir <folder>`), the confusion table of one batch folder.
// Every run log there (outputs/e1-runlogs/<batch>/<run id>.jsonl; the simulator journals are skipped) is checked for
// its hash chain, graded again against its case's development key, and set beside its stamp's fixed; void and
// crashed logs are not scored and drop out, so a restarted run counts once. Prints the table as markdown.
import { readFileSync } from 'node:fs';
import { logFiles } from './e1-replay.mjs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { NAME } from '../e1/batch.mjs';
import { buildCase } from '../e1/case.mjs';
import { confusionTable, renderTable, runRow } from '../e1/confusion.mjs';
import { grade } from '../e1/grader/grade.mjs';
import { readRecording } from '../e1/replay.mjs';
import { checkRecordedWorld } from '../e1/replay-world.mjs';
import { VOID_STATUSES } from '../e1/run-log.mjs';
import { keysPath } from './run-e1-world-report.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

// The scored rows of every run log in `folder`, in file-name order, against `keys` (the development keys file).
export async function batchRows(folder, { keys = JSON.parse(readFileSync(keysPath, 'utf8')), rows = loadDaily(), onExcluded = console.error } = {}) {
  const worlds = new Map(), out = [];
  const worldOf = c => {
    if (!worlds.has(c.id)) {
      const spec = { ...c.spec, rows };
      delete spec.from; // the draw window, which only the counterfactual check reads
      worlds.set(c.id, buildCase(spec));
    }
    return worlds.get(c.id);
  };
  for (const file of logFiles(folder)) {
    const chain = readRecording(join(folder, file));
    const status = chain.events.at(-1).status;
    if (status === 'crashed' || VOID_STATUSES.has(status)) continue;
    const c = keys.cases.find(k => k.id === chain.events[0]?.case_id);
    requireThat(c, `e1:watch: ${file} names no development case (${chain.events[0]?.case_id})`);
    try { await checkRecordedWorld(chain.events, worldOf(c), c.key); } catch (error) {
      if (!['replay_mismatch', 'unreproducible'].includes(error.code)) throw error;
      onExcluded(`Excluded ${file}: ${error.message}`);
      continue;
    }
    const run = file.slice(0, -'.jsonl'.length);
    const row = runRow({ run, events: chain.events, verdict: await grade({ events: chain.events, key: c.key, world: worldOf(c) }) });
    if (row) out.push(row);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { batch: { type: 'string' }, dir: { type: 'string' } } });
  requireThat(Boolean(values.batch) !== Boolean(values.dir), 'give --batch <name> or --dir <folder>, one of them');
  requireThat(!values.batch || NAME.test(values.batch), `--batch is letters, digits, _ and - only, not ${values.batch}`);
  const folder = values.dir ? resolve(values.dir) : join(root, 'outputs/e1-runlogs', values.batch);
  process.stdout.write(renderTable(values.batch ?? folder, confusionTable(await batchRows(folder))));
}
