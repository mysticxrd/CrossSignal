// Ticket 21: the reading page, annotations and query CLI over one development batch (e1/runlogs.mjs).
//   node scripts/e1-runlogs.mjs <batch> [--status s] [--part reason] [--mode m] [--tool t] [--case dev-NN]
//   node scripts/e1-runlogs.mjs <batch> --read [--out <file>]     (default outputs/e1-read/<batch>.html)
//   node scripts/e1-runlogs.mjs annotate <run_id> --step <step> [--mode m] [--faithful yes|no] [--note <text>] [--batch b]
// The batch folder is outputs/e1-runlogs/<batch>/ unless --dir names it; annotations go to
// reports/e1/annotations-<batch>.jsonl unless --annotations names the file.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { NAME } from '../e1/batch.mjs';
import { annotation, annotationLine, filterRuns, parseAnnotations, readBatch, readPage, sliceLine } from '../e1/runlogs.mjs';
import { readRecording } from '../e1/replay.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { keysPath } from './run-e1-world-report.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const runlogs = join(root, 'outputs/e1-runlogs');
const annotationsPath = (batch, given) => given ? resolve(given) : join(root, 'reports/e1', `annotations-${batch}.jsonl`);
const loadAnnotations = path => existsSync(path) ? parseAnnotations(readFileSync(path, 'utf8')) : new Map();
function batchOf(folder) {
  const { batch } = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8'));
  requireThat(typeof batch === 'string' && NAME.test(batch), `${folder}: batch.json names no batch of letters, digits, _ and -`);
  return batch;
}
// The first line of a log, its header, or null when it is not JSON.
const headerOf = path => { try { return JSON.parse(readFileSync(path, 'utf8').split('\n', 1)[0]); } catch { return null; } };

// The folder holding run `runId`: --dir, the --batch folder, or the one batch folder whose logs include it.
function folderOf(runId, { dir, batch }) {
  if (dir) return resolve(dir);
  if (batch) {
    requireThat(NAME.test(batch), `--batch is letters, digits, _ and - only, not ${batch}`);
    return join(runlogs, batch);
  }
  const found = existsSync(runlogs) ? readdirSync(runlogs).filter(b => existsSync(join(runlogs, b, `${runId}.jsonl`))) : [];
  requireThat(found.length === 1, found.length ? `annotate: ${runId} is in batches ${found.join(', ')}; name one with --batch`
    : `annotate: no batch in ${runlogs} holds ${runId}.jsonl; name its folder with --dir`);
  return join(runlogs, found[0]);
}

function annotate(runId, values) {
  requireThat(NAME.test(runId), `annotate: a run id is letters, digits, _ and - only, not ${runId}`);
  const folder = folderOf(runId, values), batch = batchOf(folder);
  // A batch names each log by its run id; a folder named otherwise (the fixtures, by role) is searched by header.
  const named = join(folder, `${runId}.jsonl`);
  const file = existsSync(named) ? named : readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl'))
    .map(f => join(folder, f)).find(f => headerOf(f)?.run_id === runId);
  requireThat(file, `annotate: ${folder} holds no log of run ${runId}`);
  const { bytes, events } = readRecording(file);
  requireThat(events[0].run_id === runId && events[0].batch === batch, `annotate: ${runId}.jsonl is not batch ${batch}'s run ${runId}`);
  const run = { run_id: runId, case_id: events[0].case_id, head: verifyChain(bytes.toString('utf8')).head };
  const line = annotationLine(annotation(run, { step: values.step, mode: values.mode ?? null,
    faithful: values.faithful ?? null, note: values.note ?? null }));
  const path = annotationsPath(batch, values.annotations);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, line);
  console.log(`annotated ${runId} (head ${run.head.slice(0, 12)}) in ${path}`);
}

async function batchCommand(batch, values) {
  requireThat(NAME.test(batch), `the batch is letters, digits, _ and - only, not ${batch}`);
  const folder = values.dir ? resolve(values.dir) : join(runlogs, batch);
  requireThat(existsSync(join(folder, 'batch.json')), `${folder} has no batch.json`);
  requireThat(batchOf(folder) === batch, `${folder} holds batch ${batchOf(folder)}, not ${batch}`);
  const runs = await readBatch(folder, { keys: JSON.parse(readFileSync(keysPath, 'utf8')), rows: loadDaily() });
  const annotations = loadAnnotations(annotationsPath(batch, values.annotations));
  if (values.read) {
    const out = values.out ? resolve(values.out) : join(root, 'outputs/e1-read', `${batch}.html`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, readPage(batch, runs, annotations));
    console.log(`wrote ${out}: ${runs.length} logs, failing runs first`);
    return;
  }
  const picked = filterRuns(runs, { status: values.status, part: values.part, mode: values.mode, tool: values.tool, case: values.case }, annotations);
  for (const run of picked) console.log(sliceLine(run, annotations));
  console.log(`${picked.length} of ${runs.length} logs`);
}

const ANNOTATE_OPTIONS = ['dir', 'batch', 'annotations', 'step', 'mode', 'faithful', 'note'];
const BATCH_OPTIONS = ['dir', 'annotations', 'read', 'out', 'status', 'part', 'mode', 'tool', 'case'];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: Object.fromEntries(
      ['dir', 'batch', 'annotations', 'out', 'status', 'part', 'mode', 'tool', 'case', 'step', 'faithful', 'note']
        .map(k => [k, { type: 'string' }]).concat([['read', { type: 'boolean' }]])) });
    const annotating = positionals[0] === 'annotate', given = Object.keys(values);
    const stray = given.filter(k => !(annotating ? ANNOTATE_OPTIONS : BATCH_OPTIONS).includes(k));
    requireThat(stray.length === 0, `--${stray[0]} is not an option of ${annotating ? 'annotate' : 'a batch query'}`);
    if (annotating && positionals.length === 2) annotate(positionals[1], values);
    else if (positionals.length === 1 && !annotating) await batchCommand(positionals[0], values);
    else throw new Error('usage: e1-runlogs.mjs <batch> [--read | filters] | annotate <run_id> --step <step> [...]');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
