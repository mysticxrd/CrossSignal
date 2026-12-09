// Ticket 30b: writes the public `/e1` pages under public/e1/ from committed files only (e1/site.mjs): every
// reports/e1/runlogs-<batch>.json with its .ots proof and results file, the result block's inputs and the masked logs
// already published under public/e1/<batch>/. Vite copies public/ into the deploy, where Cloudflare serves the pages
// as static files before the Worker's gate runs.
// Usage: npm run e1:site [-- --check | --add <batch> <run_id>…]
//   --add    publish masked logs from outputs/e1-export/<batch>/ (the owner's step), then write the pages
//   --check  generate in memory and fail on any extra, missing or different file; `npm run lint` runs it
// A refusal writes nothing: every log and page is checked before the first file is written.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { firstDifference } from '../e1/result-block.mjs';
import { PLAIN, siteFiles } from '../e1/site.mjs';
import { committedInputs } from './e1-result-block.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'usage: npm run e1:site [-- --check | --add <batch> <run_id>…]';
const MANIFEST = /^runlogs-(.+)\.json$/;

// What public/e1/ holds now: its pages, and its published logs by batch. Anything else there is refused.
function published(site) {
  const pages = new Map(), logs = new Map();
  if (!existsSync(site)) return { pages, logs };
  for (const entry of readdirSync(site, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === 'index.html') { pages.set('index.html', readFileSync(join(site, entry.name), 'utf8')); continue; }
    if (!entry.isDirectory()) throw new Error(`public/e1/${entry.name} is neither a generated page nor a batch folder`);
    logs.set(entry.name, new Map());
    for (const name of readdirSync(join(site, entry.name))) {
      const path = join(site, entry.name, name);
      if (!statSync(path).isFile()) throw new Error(`public/e1/${entry.name}/${name} is neither a generated page nor a published log`);
      const text = readFileSync(path, 'utf8');
      if (name.endsWith('.html')) pages.set(`${entry.name}/${name}`, text);
      else if (name.endsWith('.jsonl')) logs.get(entry.name).set(name.slice(0, -'.jsonl'.length), text);
      else throw new Error(`public/e1/${entry.name}/${name} is neither a generated page nor a published log`);
    }
  }
  return { pages, logs };
}

// Every exported batch, read from the checkout at `root`; `logs` are the published logs by batch.
function batchesAt(root, logs) {
  const reports = join(root, 'reports/e1'), names = existsSync(reports) ? readdirSync(reports) : [];
  const batches = names.filter(n => MANIFEST.test(n)).map(name => {
    const batch = name.match(MANIFEST)[1], proof = join(reports, `${name}.ots`), results = join(reports, `results-${batch}.json`);
    return { batch, manifest: readFileSync(join(reports, name), 'utf8'), proof: existsSync(proof) ? readFileSync(proof) : null,
      results: existsSync(results) ? JSON.parse(readFileSync(results, 'utf8')) : null, logs: logs.get(batch) ?? new Map() };
  });
  // A folder of pages only (a batch withdrawn) is no batch: its pages are stale and a write removes them.
  for (const [batch, runs] of logs) {
    if (runs.size && !batches.some(b => b.batch === batch)) throw new Error(`public/e1/${batch}/ has no manifest reports/e1/runlogs-${batch}.json`);
  }
  return batches;
}

// Writes `text` whole: a temporary sibling, then one rename.
function writeWhole(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.partial`, text);
  renameSync(`${path}.partial`, path);
}

export function main(argv, { root = ROOT } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    check: { type: 'boolean' }, add: { type: 'boolean' } } });
  if (values.add ? values.check || positionals.length < 2 : positionals.length > 0) throw new Error(USAGE);
  const site = join(root, 'public/e1'), now = published(site);
  const adding = new Map();
  if (values.add) {
    const [batch, ...runIds] = positionals;
    if (!PLAIN.test(batch) || !runIds.every(id => PLAIN.test(id))) throw new Error(USAGE);
    if (!existsSync(join(root, 'reports/e1', `runlogs-${batch}.json`))) throw new Error(`batch ${batch} has no manifest reports/e1/runlogs-${batch}.json`);
    if (!now.logs.has(batch)) now.logs.set(batch, new Map());
    for (const runId of runIds) {
      const from = join(root, 'outputs/e1-export', batch, `${runId}.jsonl`);
      if (!existsSync(from)) throw new Error(`${from} does not exist; export the batch first`);
      const text = readFileSync(from, 'utf8'), there = now.logs.get(batch).get(runId);
      if (there !== undefined && there !== text) throw new Error(`public/e1/${batch}/${runId}.jsonl is already published with other bytes`);
      if (there === undefined) adding.set(`${batch}/${runId}.jsonl`, text);
      now.logs.get(batch).set(runId, text);
    }
  }
  const pages = siteFiles({ block: committedInputs(root), batches: batchesAt(root, now.logs) });

  if (values.check) {
    for (const [path, text] of pages) {
      if (!now.pages.has(path)) throw new Error(`public/e1/${path} is missing; run npm run e1:site`);
      const diff = firstDifference(now.pages.get(path), text);
      if (diff) throw new Error(`public/e1/${path} line ${diff.line} is not what npm run e1:site generates\n`
        + `  page:      ${JSON.stringify(diff.actual)}\n  generated: ${JSON.stringify(diff.expected)}`);
    }
    const extra = [...now.pages.keys()].find(path => !pages.has(path));
    if (extra) throw new Error(`public/e1/${extra} is not a page npm run e1:site generates`);
    return [`public/e1/: ${pages.size} page(s) match`];
  }
  const lines = [];
  for (const [path, text] of adding) { writeWhole(join(site, path), text); lines.push(`public/e1/${path}: published`); }
  for (const [path, text] of pages) {
    if (now.pages.get(path) === text) continue;
    writeWhole(join(site, path), text);
    lines.push(`public/e1/${path}: written`);
  }
  for (const path of now.pages.keys()) {
    if (!pages.has(path)) { rmSync(join(site, path)); lines.push(`public/e1/${path}: removed`); }
  }
  return lines.length ? lines : ['public/e1/: unchanged'];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    for (const line of main(process.argv.slice(2))) console.log(line);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
