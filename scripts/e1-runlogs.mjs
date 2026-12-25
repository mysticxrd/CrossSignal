// Ticket 21 (section 7 decision 18): the query CLI and the reading page over one batch's run logs (e1/runlogs.mjs).
//   node scripts/e1-runlogs.mjs <batch> [--from dir] [--status s] [--part reason] [--mode label] [--tool name] [--case id]
//     prints the runs the filters keep, failing first; with --read [--out file] it also writes their reading page
//     (default outputs/e1-read/<batch>.html, gitignored).
//   node scripts/e1-runlogs.mjs annotate <run_id> --step <investigation step> [--mode label] [--faithful yes|no] [--note text]
//     [--batch name | --from dir] appends one line to reports/e1/annotations-<batch>.jsonl, keyed by (run_id, head).
// The batch folder (outputs/e1-runlogs/<batch>/, or --from) is only read. --annotations <file> reads or appends another file.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NAME } from '../e1/batch.mjs';
import { annotation, appendAnnotation, filterRows, headOf, mayMatch, readAnnotations, readPage, renderSlice, runRows } from '../e1/runlogs.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { logFiles } from './e1-replay.mjs';
import { gradedLogs } from './e1-watch-table.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const runlogs = join(root, 'outputs/e1-runlogs');
const USAGE = 'usage: node scripts/e1-runlogs.mjs <batch> [--read] [filters] | annotate <run_id> --step <step> [--mode m] [--faithful yes|no] [--note text]';
const OPTIONS = { from: { type: 'string' }, batch: { type: 'string' }, annotations: { type: 'string' }, out: { type: 'string' },
  read: { type: 'boolean' }, status: { type: 'string' }, part: { type: 'string' }, mode: { type: 'string' }, tool: { type: 'string' },
  case: { type: 'string' }, step: { type: 'string' }, faithful: { type: 'string' }, note: { type: 'string' } };
const annotationsFile = (values, batch) => resolve(values.annotations ?? join(root, 'reports/e1', `annotations-${batch}.jsonl`));

// The folder holding `runId`'s log: --from, the named batch's, or the one batch folder here that has it.
function folderOf(values, runId) {
  if (values.from) return resolve(values.from);
  if (values.batch) {
    if (!NAME.test(values.batch)) throw new Error(`annotate: --batch is letters, digits, _ and - only, not ${values.batch}`);
    return join(runlogs, values.batch);
  }
  const found = existsSync(runlogs) ? readdirSync(runlogs).filter(b => existsSync(join(runlogs, b, `${runId}.jsonl`))) : [];
  if (found.length !== 1) throw new Error(`annotate: ${found.length ? 'more than one batch has' : 'no batch here has'} run ${runId}; give --batch or --from`);
  return join(runlogs, found[0]);
}

function annotate(values, runId) {
  // The log whose header names the run: a batch names each file by its run id, but nothing here relies on it.
  const folder = folderOf(values, runId);
  const runOf = t => { try { return JSON.parse(t.slice(0, t.indexOf('\n'))).run_id; } catch { return null; } }; // a torn header names none
  const text = logFiles(folder).map(f => readFileSync(join(folder, f), 'utf8')).find(t => runOf(t) === runId);
  if (text === undefined) throw new Error(`annotate: no run log ${runId} in that batch`);
  const chain = verifyChain(text);
  if (!chain.ok) throw new Error(`annotate: ${runId}'s log does not verify`);
  const record = annotation({ run_id: runId, head: headOf(chain.events), step: values.step, mode: values.mode ?? null,
    faithful: values.faithful ?? null, note: values.note ?? null });
  const file = annotationsFile(values, chain.events[0].batch);
  mkdirSync(dirname(file), { recursive: true });
  appendAnnotation(file, record);
  return [`${file}: ${runId} at head ${record.head.slice(0, 12)} annotated`];
}

export async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
  if (positionals[0] === 'annotate') {
    if (positionals.length !== 2) throw new Error(USAGE);
    return annotate(values, positionals[1]);
  }
  const [batch] = positionals;
  if (positionals.length !== 1 || !NAME.test(batch)) throw new Error(USAGE);
  const unreadable = [], annotations = readAnnotations(annotationsFile(values, batch));
  const logs = await gradedLogs(resolve(values.from ?? join(runlogs, batch)), { wanted: mayMatch(values, annotations),
    onUnreadable: (file, reason) => unreadable.push({ file, reason }) });
  // The name keys the annotations file and the grade, so it must be the one the logs carry, as annotate reads it.
  const other = logs.find(l => l.events[0].batch !== batch);
  if (other) throw new Error(`${other.file} is batch ${other.events[0].batch}'s, not ${batch}'s`);
  const all = runRows(logs, annotations);
  const rows = filterRows(all, values);
  const lines = [renderSlice(rows, all.length), ...unreadable.map(u => `left out ${u.file}: ${u.reason}`)];
  if (values.read) {
    const out = resolve(values.out ?? join(root, 'outputs/e1-read', `${batch}.html`));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, readPage(batch, rows, all.length, unreadable));
    lines.push(`${out}: ${rows.length} runs, failing first`);
  }
  return lines;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    (await main(process.argv.slice(2))).forEach(line => console.log(line));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
