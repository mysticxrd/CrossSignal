// Ticket 20c: `npm run e1:batch`, a batch of development cases run by a code policy (e1/batch.mjs runBatch).
//   npm run e1:batch -- --batch <name> [--method checklist] [--repeats 3] [--cases dev-01,dev-05]
// Logs go under outputs/e1-runlogs/<batch>/; a stop is the file controls/stop-<run id> there, the operator's switch
// controls/switch. The batch lock sits beside the shared ledger in the git common folder, so one batch runs at a time
// across every worktree. Start the same command again after a kill and it runs only what the kill left unfinished.
// A code policy spends nothing, so the batch keeps its own ledger at a ceiling of zero in its folder and never opens
// the shared one (decision `own-ledger`). `--live` (a model batch, paid) refuses until the owner asks for one.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { NAME, runBatch } from '../e1/batch.mjs';
import { buildCase } from '../e1/case.mjs';
import { CODE_KEY, codeCard, codeProvider } from '../e1/code-provider.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { keysPath } from './run-e1-world-report.mjs';
import { methods } from './verify-e1.mjs';
import { batchSystem, checkLog, logFiles } from './e1-replay.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PREREGISTERED = JSON.parse(readFileSync(new URL('../e1/preregistration.json', import.meta.url), 'utf8')).batch;
const METHODS = Object.keys(methods({}));

// The batch lock's path: beside the shared ledger (order-recovery/budget.mjs) in the git common folder.
export const sharedLockPath = () => resolve(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'],
  { cwd: root, encoding: 'utf8' }).trim(), 'crosssignal-e1-batch-lock.sqlite');

// Runs the command `args` with logs under `dir` and the lock at `lockPath`; returns runBatch's list of runs.
export async function batchCommand(args, { dir = resolve(root, 'outputs/e1-runlogs'), lockPath, log = console.log } = {}) {
  const { values } = parseArgs({ args, options: { batch: { type: 'string' }, method: { type: 'string', default: 'checklist' },
    repeats: { type: 'string', default: String(PREREGISTERED.runs_per_case) }, cases: { type: 'string' }, live: { type: 'boolean' } } });
  requireThat(!values.live, 'live_batch_refused: a model batch is paid and waits for the owner to ask for one');
  requireThat(typeof values.batch === 'string' && NAME.test(values.batch), `give --batch <name>, letters, digits, _ and - only, not ${values.batch}`);
  requireThat(METHODS.includes(values.method), `--method is one of ${METHODS.join(', ')}, not ${values.method}`);
  const keyed = JSON.parse(readFileSync(keysPath, 'utf8')).cases, wanted = values.cases?.split(',') ?? keyed.map(c => c.id);
  for (const id of wanted) requireThat(keyed.some(c => c.id === id), `no development case ${id}`);
  const rows = loadDaily(), cases = keyed.filter(c => wanted.includes(c.id)).map(c => {
    const spec = { ...c.spec, rows };
    delete spec.from; // the draw window, which only the counterfactual check reads
    return { id: c.id, key: c.key, world: buildCase(spec), rebuild: fix => buildCase({ ...spec, fix }) };
  });
  const card = codeCard(values.method), byId = new Map(cases.map(c => [c.id, c]));
  mkdirSync(join(dir, values.batch), { recursive: true });
  const budget = new OrderBudget(join(dir, values.batch, 'ledger.sqlite'), 0);
  try {
    const runs = await runBatch({ batch: values.batch, cases, repeats: Number(values.repeats), card, apiKey: CODE_KEY, budget, runMicros: 0, dir,
      system: batchSystem(values.method),
      lockPath: lockPath ?? sharedLockPath(), fetchFor: ({ caseId }) => codeProvider(card, methods(byId.get(caseId).key)[values.method]).fetchImpl });
    for (const r of runs) log(`${r.run_id.padEnd(32)} ${r.ran ? 'ran    ' : 'skipped'} ${r.status}`);
    log(`${runs.filter(r => r.ran).length} ran, ${runs.filter(r => !r.ran).length} already closed; logs in ${join(dir, values.batch)}`);
    const folder = join(dir, values.batch);
    for (const file of logFiles(folder)) {
      const result = await checkLog(join(folder, file));
      log(`replay ${file}: ${result.status} ${result.detail ?? result.head}`);
    }
    return runs;
  } finally {
    budget.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await batchCommand(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
