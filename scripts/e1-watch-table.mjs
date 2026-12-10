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

// Every run log in `folder`, in file-name order, graded the way e1:watch grades it (chain, recorded world, grader)
// against `keys` (the development keys file): { file, events, verdict, excluded, cause }, cause the key's. A void or crashed log has no verdict;
// a log whose recorded world does not reproduce has none either, and `excluded` says why.
export async function gradedLogs(folder, { keys = JSON.parse(readFileSync(keysPath, 'utf8')), rows = loadDaily() } = {}) {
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
    const { events } = readRecording(join(folder, file)), status = events.at(-1).status;
    const log = { file, events, verdict: null, excluded: null };
    out.push(log);
    if (status === 'crashed' || VOID_STATUSES.has(status)) continue;
    const c = keys.cases.find(k => k.id === events[0]?.case_id);
    requireThat(c, `e1:watch: ${file} names no development case (${events[0]?.case_id})`);
    log.cause = c.key.cause;
    try { await checkRecordedWorld(events, worldOf(c), c.key); } catch (error) {
      if (!['replay_mismatch', 'unreproducible'].includes(error.code)) throw error;
      log.excluded = error.message;
      continue;
    }
    log.verdict = await grade({ events, key: c.key, world: worldOf(c) });
  }
  return out;
}

// The scored rows of every run log in `folder`, in file-name order, against `keys` (the development keys file).
export async function batchRows(folder, { onExcluded = console.error, ...options } = {}) {
  const out = [];
  for (const { file, events, verdict, excluded } of await gradedLogs(folder, options)) {
    if (excluded) onExcluded(`Excluded ${file}: ${excluded}`);
    const row = verdict && runRow({ run: file.slice(0, -'.jsonl'.length), events, verdict });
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
