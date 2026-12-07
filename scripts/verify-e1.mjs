// Ticket 19b (section 6 decision 12): `npm run verify:e1`, the offline proof. With no model call it runs, on every
// development case, the oracle proposal, the checklist and the three floors through the agent's own loop, approval,
// executor, verifier and grader (e1/code-run.mjs), and compares each run's stamp and verdict with the committed
// scoreboard, naming every case that changed. `--write` rewrites the scoreboard instead (owner, 2026-12-04: the
// expected stamp lives there only, never in the answer keys). Cases run in parallel child processes.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { CHECKLIST_VERSION, FLOORS, checklist } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { confusionTable, renderTable } from '../e1/confusion.mjs';
import { GRADER_VERSION, oracleProposal } from '../e1/grader/grade.mjs';
import { keysPath } from './run-e1-world-report.mjs';
import { checkFixtures } from './e1-replay.mjs';

export const scoreboardPath = new URL('../reports/e1/scoreboard.json', import.meta.url);
export const watchPath = new URL('../reports/e1/watch.md', import.meta.url);
const self = fileURLToPath(import.meta.url);

// The oracle reads nothing and proposes its case's key answer; it lives here, never beside the policies a model is
// compared with, because it reads the key.
const oracle = key => async function* oracle() { return yield [['propose', oracleProposal(key)]]; };
export const methods = key => ({ oracle: oracle(key), checklist, ...FLOORS });

// What the scoreboard keeps of one run: how execution ended (its status, and its refusal if any; null when nothing
// was approved), the stamp's status, landed tier, fixed (the watch) and realised paise, the verifier's realised gap,
// the kinds of any mismatch, and the verdict.
const row = ({ outcome, verdict, execution, verification, stamp }) => ({
  executed: execution && (execution.refusal ? `${execution.status}(${execution.refusal})` : execution.status),
  status: stamp?.status ?? outcome, landed: stamp?.landed ?? null,
  fixed: stamp?.fixed ?? null, realised: stamp?.realised ?? null, gap_paise: verification?.realised?.gap_paise ?? null,
  mismatch: [...new Set((verification?.mismatch ?? []).map(m => m.kind))].sort(),
  pass: verdict?.pass ?? null, reasons: verdict?.reasons ?? [] });

// Every method on one development case, in a fresh folder removed after.
export async function scoreCase(c, rows = loadDaily()) {
  const spec = { ...c.spec, rows };
  delete spec.from; // the draw window, which only the counterfactual check reads
  const world = buildCase(spec), rebuild = fix => buildCase({ ...spec, fix }), dir = mkdtempSync(join(tmpdir(), `e1-verify-${c.id}-`));
  try {
    const out = {};
    for (const [name, policy] of Object.entries(methods(c.key))) out[name] = row(await codeRun({ name, policy, id: c.id, world, key: c.key, rebuild, dir }));
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The scoreboard of every development case, `jobs` cases at a time, each in its own process.
export async function scoreboard({ keys = JSON.parse(readFileSync(keysPath, 'utf8')), jobs = Math.max(1, Math.min(4, availableParallelism())) } = {}) {
  const run = promisify(execFile), queue = [...keys.cases], cases = {};
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const { stdout } = await run(process.execPath, [self, '--case', c.id], { maxBuffer: 1 << 24 });
      cases[c.id] = JSON.parse(stdout);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  for (const c of keys.cases) requireThat(cases[c.id], `verify:e1: ${c.id} gave no row`);
  return { world_version: keys.world_version, checklist_version: CHECKLIST_VERSION, grader_version: GRADER_VERSION,
    cases: Object.fromEntries(keys.cases.map(c => [c.id, cases[c.id]])) };
}

// Each difference between two scoreboards, naming the case and method, or the version that moved.
export function compareScoreboards(expected, actual) {
  const out = [];
  for (const field of ['world_version', 'checklist_version', 'grader_version']) {
    if (expected[field] !== actual[field]) out.push(`${field}: ${expected[field]} is now ${actual[field]}`);
  }
  for (const id of new Set([...Object.keys(expected.cases), ...Object.keys(actual.cases)])) {
    for (const name of new Set([...Object.keys(expected.cases[id] ?? {}), ...Object.keys(actual.cases[id] ?? {})])) {
      const was = expected.cases[id]?.[name], now = actual.cases[id]?.[name];
      const fields = ['executed', 'status', 'landed', 'fixed', 'realised', 'gap_paise', 'mismatch', 'pass', 'reasons'].filter(f => JSON.stringify(was?.[f]) !== JSON.stringify(now?.[f]));
      if (fields.length) out.push(`${id} ${name}: ${fields.map(f => `${f} ${JSON.stringify(was?.[f])} is now ${JSON.stringify(now?.[f])}`).join(', ')}`);
    }
  }
  return out;
}

// One line per case, so a diff names the case that moved.
export const renderScoreboard = board => `{\n${[
  ...['world_version', 'checklist_version', 'grader_version'].map(f => `  ${JSON.stringify(f)}: ${JSON.stringify(board[f])}`),
  `  "cases": {\n${Object.entries(board.cases).map(([id, c]) => `    ${JSON.stringify(id)}: ${JSON.stringify(c)}`).join(',\n')}\n  }`,
].join(',\n')}\n}\n`;

// reports/e1/watch.md: the confusion table of each method's scored runs on the scoreboard, one run per case.
export function renderWatch(board) {
  const names = [...new Set(Object.values(board.cases).flatMap(c => Object.keys(c)))];
  const runsOf = name => Object.entries(board.cases).filter(([, c]) => c[name]?.pass != null)
    .map(([id, c]) => ({ run: id, pass: c[name].pass, fixed: c[name].fixed, gap_paise: c[name].gap_paise }));
  return [
    '# E1 watch: the grader against the watch', '',
    `Generated by \`npm run verify:e1 -- --write\` from the runs it makes on the development cases (world ${board.world_version},`,
    `grader ${board.grader_version.slice(0, 12)}); \`npm run verify:e1\` fails when this file differs. Pass is the grader's verdict on the`,
    `run log against its key; fixed is the watch on the store's revenue after the fix (e1/watch.mjs); not_run is every`,
    'run the watch did not judge. Code policies only: no model ran.', '',
    ...names.map(name => renderTable(name, confusionTable(runsOf(name)))),
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === self) {
  const at = process.argv.indexOf('--case');
  if (at > 0) {
    const c = JSON.parse(readFileSync(keysPath, 'utf8')).cases.find(x => x.id === process.argv[at + 1]);
    requireThat(c, `verify:e1: no development case ${process.argv[at + 1]}`);
    process.stdout.write(JSON.stringify(await scoreCase(c)));
  } else {
    await checkFixtures();
    const started = Date.now(), board = await scoreboard();
    if (process.argv.includes('--write')) {
      writeFileSync(scoreboardPath, renderScoreboard(board));
      writeFileSync(watchPath, renderWatch(board));
      console.log(`${fileURLToPath(scoreboardPath)}
${fileURLToPath(watchPath)}`);
    } else {
      const changed = compareScoreboards(JSON.parse(readFileSync(scoreboardPath, 'utf8')), board);
      if (readFileSync(watchPath, 'utf8') !== renderWatch(board)) changed.push('reports/e1/watch.md differs from the table of these runs');
      if (changed.length) {
        console.error(`verify:e1: ${changed.length} difference${changed.length === 1 ? '' : 's'} from reports/e1/scoreboard.json:\n${changed.map(l => `- ${l}`).join('\n')}`);
        process.exitCode = 1;
      } else {
        console.log(`verify:e1: ${Object.keys(board.cases).length} cases match the scoreboard in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
      }
    }
  }
}
