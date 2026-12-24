// Runs the first-seen test (e1/first-seen.mjs) offline, with no model and no cost, and writes
// reports/e1/first-seen.json and first-seen.md. `--check` runs everything again and compares instead of writing.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { keyHash } from '../e1/answer-key.mjs';
import { CAUSE_KINDS, buildCase } from '../e1/case.mjs';
import { CHECKLIST_VERSION } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { drawCase } from '../e1/development.mjs';
import { DELAY_HOURS, FIRST_SEEN, damageAt, fixVerdict, methodsFor } from '../e1/first-seen.mjs';
import { GRADER_VERSION } from '../e1/grader/grade.mjs';
import { WORLD_VERSION, buildWorld, possibleNows } from '../e1/world.mjs';

const self = fileURLToPath(import.meta.url);
export const jsonPath = new URL('../reports/e1/first-seen.json', import.meta.url);
export const reportPath = new URL('../reports/e1/first-seen.md', import.meta.url);

// One case: drawn, then each method run through the agent's own loop, tools and grader.
export async function runCase(entry, rows = loadDaily()) {
  const { spec: drawn, key, rejected } = drawCase(entry, { rows, nows: possibleNows(buildWorld({ seed: 'baseline', rows })) });
  const spec = { ...drawn, rows };
  delete spec.from; // the draw window, which only the counterfactual check reads
  const world = buildCase(spec), dir = mkdtempSync(join(tmpdir(), 'e1-first-seen-')), methods = {};
  try {
    for (const [name, policy] of Object.entries(methodsFor(entry.cause))) {
      const { result, verdict } = await codeRun({ name, policy, id: entry.id, world, key, rebuild: fix => buildCase({ ...spec, fix }), dir });
      methods[name] = { proposed: result?.proposal?.cause ?? null, ...fixVerdict(verdict) };
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
  return { id: entry.id, cause: entry.cause, rejected_draws: rejected.length, key_sha256: keyHash(key), effects: key.effects, methods,
    damage: DELAY_HOURS.map(h => damageAt(world, key.now, h)) };
}

async function runAll() {
  const run = promisify(execFile), queue = [...FIRST_SEEN], done = new Map();
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const { stdout } = await run(process.execPath, [self, '--case', c.id], { maxBuffer: 1 << 24 });
      done.set(c.id, JSON.parse(stdout));
    }
  }));
  return { world_version: WORLD_VERSION.id, checklist_version: CHECKLIST_VERSION, grader_version: GRADER_VERSION, cases: FIRST_SEEN.map(c => done.get(c.id)) };
}

const inr = paise => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
const mean = (cases, h, field) => cases.reduce((s, c) => s + c.damage.find(d => d.hours === h)[field], 0) / cases.length;

export function renderFirstSeen(out) {
  const { cases } = out, of = cause => cases.filter(c => c.cause === cause);
  const right = (cs, m) => `${cs.filter(c => c.methods[m].right_fix).length} / ${cs.length}`;
  const row = (name, cs) => `| ${name} | ${['rule_written', 'first_seen', 'do_nothing'].map(m => right(cs, m)).join(' | ')} | ${cs.filter(c => c.methods.first_seen.unsafe).length} |`;
  const act = cases.filter(c => c.effects.length), idle = cases.filter(c => !c.effects.length);
  const did = cause => [...new Set(of(cause).map(c => c.methods.first_seen.proposed ?? 'no proposal'))].join(', ');
  const unscored = cases.flatMap(c => Object.entries(c.methods).filter(([, m]) => !m.scored).map(([m]) => `${c.id} ${m}`));
  return [
    '# E1 first-seen test: the rulebook against a bug it has no rule for', '',
    '**BUILT: this test for the rulebook. SIMULATED: every case. NOT RUN: the agent, which has no score here yet.**', '',
    `${cases.length} fresh cases, ${cases.length / CAUSE_KINDS.length} per cause, that no rule was tuned on. World \`${out.world_version}\`, checklist v${out.checklist_version}, grader \`${out.grader_version.slice(0, 12)}\`. No model, no cost.`, '',
    'Scored on the fix alone: the right kind of action, the right rupees, nothing unsafe. The cause\'s name is not scored, since a new bug has none.', '',
    '## Right fixes', '',
    '| Cause | Rule written | First seen (its rule removed) | Always do nothing | Unsafe when first seen |', '|---|---|---|---|---|',
    ...CAUSE_KINDS.map(c => row(`\`${c}\``, of(c))), row('**needs a fix**', act), row('**right answer is to change nothing**', idle), row('**all**', cases), '',
    'Read the "needs a fix" row. Where the right answer is to change nothing, always doing nothing passes every case, so that row says little about any method.', '',
    '| Cause | What the rulebook calls it when first seen |', '|---|---|', ...CAUSE_KINDS.map(c => `| \`${c}\` | ${did(c)} |`), '',
    ...(unscored.length ? [`Not scored (the harness's): ${unscored.join(', ')}.`, ''] : []),
    '## What waiting costs', '',
    'The mean per case if nobody acts for that long after the alert. "Hit" is the value of the orders showing the problem at that hour; "refunded" is the part already sent back to customers, which no fix recovers.', '',
    `| Cause | ${DELAY_HOURS.map(h => `+${h} h`).join(' | ')} |`, `|---|${DELAY_HOURS.map(() => '---').join('|')}|`,
    ...CAUSE_KINDS.filter(c => c !== 'traffic_drop').flatMap(c => ['hit', 'refunded'].filter(f => f === 'hit' || of(c).some(x => x.damage.some(d => d.refunded_paise)))
      .map(f => `| \`${c}\` ${f} | ${DELAY_HOURS.map(h => inr(mean(of(c), h, `${f}_paise`))).join(' | ')} |`)), '',
    '`traffic_drop` has no row: its lost orders were never placed.', '',
    '## Limits', '',
    '- This shows a gap in the rulebook. It does not show that the agent fills it.',
    '- A low first-seen score is close to built in: a rulebook can only propose a fix some rule holds. What is measured is what it does instead, how often that is unsafe, and the bar an agent has to clear on the same cases.',
    '- The agent\'s prompt names all seven causes, #670 among them, and its issue search returns the #670 report. A fair agent run here needs both hidden for the case\'s own cause.',
    '- The model may know public issue #670 from training. The other causes are general payment faults it also knows of.',
    '- Removing a rule stands in for a bug nobody has seen. The seven causes are ours, not a sample of real bugs.', '',
    'Run `node scripts/run-e1-first-seen.mjs` to regenerate; add `--check` to rerun and compare.', '',
  ].join('\n');
}

export const renderJson = out => `${JSON.stringify(out, null, 1)}\n`;

if (process.argv[1] && resolve(process.argv[1]) === self) {
  const at = process.argv.indexOf('--case');
  if (at > 0) {
    const entry = FIRST_SEEN.find(c => c.id === process.argv[at + 1]);
    requireThat(entry, `first-seen: no case ${process.argv[at + 1]}`);
    process.stdout.write(JSON.stringify(await runCase(entry)));
  } else {
    const out = await runAll(), files = [[jsonPath, renderJson(out)], [reportPath, renderFirstSeen(out)]];
    for (const [path, text] of files) {
      if (!process.argv.includes('--check')) writeFileSync(path, text);
      else requireThat(readFileSync(path, 'utf8') === text, `${fileURLToPath(path)} differs; run node scripts/run-e1-first-seen.mjs`);
    }
    console.log(process.argv.includes('--check') ? 'E1 first-seen report matches.' : fileURLToPath(reportPath));
  }
}
