// Ticket 22c: `npm run e1:watch -- --batch <name>` (or `--dir <folder>`), the confusion table of one batch folder.
// Every run log there (outputs/e1-runlogs/<batch>/<run id>.jsonl; the simulator journals are skipped) is checked for
// its hash chain, graded again against its case's development key, and set beside its stamp's fixed; void and
// crashed logs are not scored and drop out, so a restarted run counts once. Prints the table as markdown.
import { existsSync, readFileSync } from 'node:fs';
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
import { pinnedToolset } from '../e1/prompt.mjs';
import { checkRecordedWorld } from '../e1/replay-world.mjs';
import { VOID_STATUSES, cardinality, verifyChain } from '../e1/run-log.mjs';
import { keysPath } from './run-e1-world-report.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

// Every run log in `folder`, in file-name order, graded the way e1:watch grades it (chain, recorded world, grader)
// against `keys` (the development keys file): { file, events, verdict, excluded, cause }, cause the key's. A void or crashed log has no verdict;
// a log whose recorded world does not reproduce has none either, and `excluded` says why. A log that breaks
// cardinality is graded as the grader grades it, a harness_error fail, and its recorded world is not replayed. A log
// with no readable events (a broken hash chain, or an empty file a writer left) throws, unless `onUnreadable` is given:
// then it is told the file and the reason and the log is left out, so one torn file does not hide the rest.
// A log `wanted(events)` refuses is still read, checked and listed, but not replayed or graded (no verdict), so an
// unexpected internal error its grading would have thrown does not surface.
export async function gradedLogs(folder, { keys = JSON.parse(readFileSync(keysPath, 'utf8')), rows = loadDaily(), onUnreadable = null, only = null, wanted = null } = {}) {
  const worlds = new Map(), out = [];
  // Ticket 45C2: recorded calls run again on the toolset the batch's pin names; a folder with no pin is version 3's.
  const pinPath = join(folder, 'batch.json');
  const toolset = pinnedToolset(existsSync(pinPath) ? JSON.parse(readFileSync(pinPath, 'utf8')) : null);
  const worldOf = c => {
    if (!worlds.has(c.id)) {
      const spec = { ...c.spec, rows };
      delete spec.from; // the draw window, which only the counterfactual check reads
      worlds.set(c.id, buildCase(spec));
    }
    return worlds.get(c.id);
  };
  for (const file of logFiles(folder)) {
    if (only !== null && file !== only) continue;
    const chain = verifyChain(readFileSync(join(folder, file), 'utf8'));
    const unreadable = !chain.ok ? `invalid_log: breaks its hash chain at seq ${chain.error.seq}: ${chain.error.reason}`
      : chain.events.length === 0 ? 'invalid_log: the file holds no events' : null;
    if (unreadable) {
      if (!onUnreadable) throw new Error(unreadable);
      onUnreadable(file, unreadable);
      continue;
    }
    const { events } = chain, broken = cardinality(events).length > 0, status = events.at(-1).status;
    const log = { file, events, verdict: null, excluded: null };
    out.push(log);
    if (!broken && (status === 'crashed' || VOID_STATUSES.has(status))) continue;
    const c = keys.cases.find(k => k.id === events[0]?.case_id);
    requireThat(c, `e1:watch: ${file} names no development case (${events[0]?.case_id})`);
    log.cause = c.key.cause;
    if (wanted && !wanted(events)) continue;
    if (!broken) {
      try { await checkRecordedWorld(events, worldOf(c), c.key, toolset); } catch (error) {
        if (!['replay_mismatch', 'unreproducible'].includes(error.code)) throw error;
        log.excluded = error.message;
        continue;
      }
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
