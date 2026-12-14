// Ticket 45E: the figure check on wording and evidence it was never developed on, offline; nothing is sent.
//   node scripts/e1-figure-eval.mjs build    draws the held-apart cases and writes their reports (e1/figure-eval/set.json)
//   node scripts/e1-figure-eval.mjs report [--check]    scores both paths and writes reports/e1/figure-eval.md
// The cases are drawn from seeds no development run, control or batch uses (fe-01 to fe-08), and the sealed judge test
// is never read. `build` refuses to replace a set already written: the set is frozen before anything is scored on it.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { drawCase } from '../e1/development.mjs';
import { SET_PATH, TOOLS, evaluate, renderReport } from '../e1/figure-eval.mjs';
import { openSimulator } from '../e1/simulator.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { ist } from '../e1/tools/core.mjs';
import { buildWorld, possibleNows } from '../e1/world.mjs';

const REPORT = fileURLToPath(new URL('../reports/e1/figure-eval.md', import.meta.url));
const CASES = [['fe-01', 'plugin_670'], ['fe-02', 'late_authorization'], ['fe-03', 'webhook_disabled'], ['fe-04', 'upi_outage'],
  ['fe-05', 'traffic_drop'], ['fe-06', 'bad_deploy'], ['fe-07', 'webhook_delayed'], ['fe-08', 'plugin_670']];
const HOUR = 3600;

// One case's reports as a run reads them: the five checks over the 24 hours to "now", and the same five over a window
// that ended 6 hours earlier (stale: what an earlier call would have shown).
async function caseEvidence(id, cause, { rows, nows }) {
  const drawn = drawCase({ id, cause }, { rows, nows }), now = drawn.key.now;
  const dir = mkdtempSync(join(tmpdir(), 'e1-figure-eval-'));
  const sim = openSimulator({ world: buildCase({ ...drawn.spec, rows }), journal: join(dir, 'eval.sim.jsonl'), clock: () => now });
  try {
    const read = async (from, to) => Promise.all(TOOLS.map(async tool => {
      const envelope = await TOOLSET.call(tool, { from, to }, { backend: sim.backend, clock: { now: () => now } });
      return { tool, arguments: JSON.stringify({ from, to }), text: JSON.stringify({ ...envelope, as_of: ist(now), calls_left: 20 }) };
    }));
    return { id, cause, now, results: await read(now - 24 * HOUR, now), stale: await read(now - 30 * HOUR, now - 6 * HOUR) };
  } finally {
    sim.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function build() {
  if (existsSync(SET_PATH)) throw new Error(`${SET_PATH} exists: the set is frozen; delete it by hand only to start a new set`);
  const rows = loadDaily(), nows = possibleNows(buildWorld({ seed: 'baseline', rows }));
  const cases = [];
  for (const [id, cause] of CASES) cases.push(await caseEvidence(id, cause, { rows, nows }));
  writeFileSync(SET_PATH, `${JSON.stringify({ note: 'Ticket 45E held-apart evidence: check reports from cases drawn on seeds fe-01 to fe-08, which no development run, control or batch uses. Written once by node scripts/e1-figure-eval.mjs build; never edited.', cases }, null, 1)}\n`);
}

export function report({ check = false } = {}) {
  const text = renderReport(evaluate());
  if (check) {
    if (readFileSync(REPORT, 'utf8').replace(/\r\n/g, '\n') !== text) throw new Error('reports/e1/figure-eval.md is out of date: run node scripts/e1-figure-eval.mjs report');
    return text;
  }
  writeFileSync(REPORT, text);
  return text;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const run = command === 'build' ? build() : command === 'report' ? Promise.resolve(report({ check: rest.includes('--check') }))
    : Promise.reject(new Error('usage: node scripts/e1-figure-eval.mjs build | report [--check]'));
  run.then(() => {}, error => { console.error(error.message); process.exitCode = 1; });
}
