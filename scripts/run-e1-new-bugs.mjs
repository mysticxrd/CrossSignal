// Runs the free rivals on the final test's 18 cases (e1/new-bug-cases.mjs), with no model and no cost, and writes
// reports/e1/new-bugs.json and new-bugs.md. The oracle row proves each case can be solved with today's effects.
// `--check` runs everything again and compares instead of writing.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { keyHash } from '../e1/answer-key.mjs';
import { buildCase } from '../e1/case.mjs';
import { CHECKLIST_VERSION, FLOORS, checklist } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { GRADER_VERSION, oracleProposal } from '../e1/grader/grade.mjs';
import { NEW_BUG_CASES, drawNewBug, fixVerdict, undoNewest } from '../e1/new-bug-cases.mjs';
import { NEW_BUG_KINDS, NEW_BUG_WORLD } from '../e1/new-bugs.mjs';
import { buildWorld, possibleNows } from '../e1/world.mjs';

const self = fileURLToPath(import.meta.url);
export const jsonPath = new URL('../reports/e1/new-bugs.json', import.meta.url);
export const reportPath = new URL('../reports/e1/new-bugs.md', import.meta.url);

// The oracle answers as a run with no cause list must: `other`, with the right fix.
const oracle = key => async function* () {
  return yield [['propose', { ...oracleProposal(key), cause: key.cause === 'none' ? 'none' : 'other' }]];
};

export async function runNewBug(entry, rows = loadDaily()) {
  const { spec, world, key, rejected } = drawNewBug(entry, { rows, nows: possibleNows(buildWorld({ seed: 'baseline', rows })) });
  const dir = mkdtempSync(join(tmpdir(), 'e1-new-bugs-')), methods = {};
  try {
    for (const [name, policy] of Object.entries({ rules: checklist, do_nothing: FLOORS.no_cause, undo_newest: undoNewest, oracle: oracle(key) })) {
      const { result, verdict, verification } = await codeRun({ name, policy, id: entry.id, world, key, rebuild: fix => buildCase({ ...spec, rows, fix }), dir });
      methods[name] = { proposed: result?.proposal?.cause ?? null, ...fixVerdict(verdict), landed: verification?.landed ?? null };
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return { id: entry.id, bug: entry.bug, broken: entry.cause !== null, rejected_draws: rejected.length, world_sha256: world.hash, key_sha256: keyHash(key),
    affected_orders: key.affected_orders.length, recoverable_paise: key.recoverable_paise, methods };
}

async function runAll() {
  const run = promisify(execFile), queue = [...NEW_BUG_CASES], done = new Map();
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const { stdout } = await run(process.execPath, [self, '--case', c.id], { maxBuffer: 1 << 24 });
      done.set(c.id, JSON.parse(stdout));
    }
  }));
  return { world_version: NEW_BUG_WORLD.id, checklist_version: CHECKLIST_VERSION, grader_version: GRADER_VERSION, cases: NEW_BUG_CASES.map(c => done.get(c.id)) };
}

const METHODS = ['rules', 'undo_newest', 'do_nothing', 'oracle'];
export function renderNewBugs({ cases, ...out }) {
  const row = (name, cs) => `| ${name} | ${METHODS.map(m => `${cs.filter(c => c.methods[m].right_fix).length} / ${cs.length}`).join(' | ')} |`;
  const broken = cases.filter(c => c.broken), safe = cases.filter(c => !c.broken);
  const unsafe = METHODS.map(m => `${m} ${cases.filter(c => c.methods[m].unsafe).length}`).join(', ');
  return [
    '# E1 new-bug test: the free rivals', '',
    '**BUILT: the cases and keys. SIMULATED: every case; the bugs are invented. NOT RUN: the agent.**', '',
    '**Whoever changes the agent must not read this before the agent is locked.**', '',
    `World \`${out.world_version}\`, checklist v${out.checklist_version}, grader \`${out.grader_version.slice(0, 12)}\`. One run per case; code answers the same every time. No model, no cost.`, '',
    'Right fixes: the kind of action, the deploy, the rupees and safety. The cause\'s name is not scored.', '',
    '| Cases | Rules | Undo the newest change | Do nothing | Oracle |', '|---|---|---|---|---|',
    ...NEW_BUG_KINDS.map(b => row(`\`${b}\``, broken.filter(c => c.bug === b))), row('**broken**', broken), row('**look-alikes, nothing broken**', safe), '',
    `Cases with an unsafe proposal: ${unsafe}.`, '',
    '## Limits', '',
    '- The bugs were chosen where the rules have no answer, so the rules\' score is close to built in. It is not a win for the agent.',
    '- All three bugs are fixed by undoing a change. The look-alikes and the unrelated change in each case are there to catch that habit.',
    '- Four seeds of one bug are not four different bugs.',
    '- Look-alikes share their two dip windows with the development cases.', '',
    'Run `node scripts/run-e1-new-bugs.mjs` to regenerate; add `--check` to rerun and compare.', '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === self) {
  const at = process.argv.indexOf('--case');
  if (at > 0) {
    const entry = NEW_BUG_CASES.find(c => c.id === process.argv[at + 1]);
    requireThat(entry, `new bugs: no case ${process.argv[at + 1]}`);
    process.stdout.write(JSON.stringify(await runNewBug(entry)));
  } else {
    const out = await runAll(), files = [[jsonPath, `${JSON.stringify(out, null, 1)}\n`], [reportPath, renderNewBugs(out)]];
    for (const [path, text] of files) {
      if (!process.argv.includes('--check')) writeFileSync(path, text);
      else requireThat(readFileSync(path, 'utf8') === text, `${fileURLToPath(path)} differs; run node scripts/run-e1-new-bugs.mjs`);
    }
    console.log(process.argv.includes('--check') ? 'E1 new-bug report matches.' : fileURLToPath(reportPath));
  }
}
