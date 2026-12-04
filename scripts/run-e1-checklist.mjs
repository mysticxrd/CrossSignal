// Ticket 13b: runs the checklist baseline and the three constant floors on the development cases through the agent's
// loop (e1/code-run.mjs) and writes reports/e1/checklist.md: each method's passes, gate 4 (02-evals decision 2), the
// checklist's rules and its logged changes, and every case's verdict with the grader's reasons. Every figure comes
// from the graded runs and the committed keys. `--check` reruns everything and compares instead of writing.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { CHANGES, CHECKLIST_VERSION, FLOORS, RULES, THRESHOLDS, checklist } from '../e1/checklist.mjs';
import { codeRun } from '../e1/code-run.mjs';
import { keysPath } from './run-e1-world-report.mjs';

export const reportPath = new URL('../reports/e1/checklist.md', import.meta.url);
export const METHODS = Object.freeze({ checklist, ...FLOORS });
const LABELS = Object.freeze({ checklist: `checklist v${CHECKLIST_VERSION}`, no_cause: 'floor: always no cause', always_670: 'floor: always #670', always_wait: 'floor: always wait' });

// A clean case has a cause and no decoy (GLOSSARY).
const clean = key => key.cause !== 'none' && key.decoy === null;

// Gate 4 from one method's runs ({ key, verdict }): every clean case passes, and some other case fails with a reason.
// A run not scored (void, crashed or never admitted) is neither a pass nor a checklist failure: it is the harness's,
// listed on its own, and the gate can't pass until every case is scored.
export function gateFour(runs) {
  const unscored = runs.filter(r => !r.verdict.scored), scored = runs.filter(r => r.verdict.scored);
  const cleanRuns = scored.filter(r => clean(r.key)), failed = scored.filter(r => !r.verdict.pass);
  const cleanFailed = cleanRuns.filter(r => !r.verdict.pass);
  const otherFailed = failed.filter(r => !clean(r.key)), named = otherFailed.filter(r => r.verdict.reasons.length > 0);
  return { clean: cleanRuns.length, cleanPassed: cleanRuns.length - cleanFailed.length, cleanFailed, failed, otherFailed, named, unscored,
    pass: unscored.length === 0 && cleanFailed.length === 0 && named.length > 0 && named.length === otherFailed.length };
}

// The verdict of a case admission refused: no run log, so nothing was graded.
const notRun = outcome => ({ scored: false, pass: null, reasons: [], status: outcome });

// Every method on every development case. Logs go in `dir` when given (the caller keeps them), else in a fresh
// temporary folder removed after; `worlds` (case id to built world) saves a caller that has built them already.
export async function runAll({ keys = JSON.parse(readFileSync(keysPath, 'utf8')), rows = loadDaily(), dir: given, worlds } = {}) {
  const dir = given ?? mkdtempSync(join(tmpdir(), 'e1-checklist-report-'));
  try {
    const runs = Object.fromEntries(Object.keys(METHODS).map(name => [name, []]));
    for (const c of keys.cases) {
      const spec = { ...c.spec, rows };
      delete spec.from; // the draw window, which only the counterfactual check reads
      const world = worlds?.get(c.id) ?? buildCase(spec);
      for (const [name, policy] of Object.entries(METHODS)) {
        const { outcome, result, path, verdict } = await codeRun({ name, policy, id: c.id, world, key: c.key, rebuild: fix => buildCase({ ...spec, fix }), dir });
        runs[name].push({ id: c.id, key: c.key, outcome, path, result, proposed: result?.proposal?.cause ?? null, calls: result?.calls ?? 0,
          verdict: verdict ?? notRun(outcome) });
      }
    }
    return runs;
  } finally {
    if (!given) rmSync(dir, { recursive: true, force: true });
  }
}

const code = text => '`' + text + '`';
const inr = paise => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
const ruleOf = cause => RULES.find(r => r.cause === cause)?.rule ?? '?';
const cell = r => (!r.verdict.scored ? `not scored: ${r.verdict.status}` : r.verdict.pass ? 'pass' : `fail: ${r.verdict.reasons.join(', ')}`);
// What the checklist did: the rule that fired and its cause, or that it proposed nothing.
const fired = r => (r.proposed === null ? 'no proposal' : `rule ${ruleOf(r.proposed)} proposed ${code(r.proposed)}`);

export function renderChecklistReport(runs, keys = JSON.parse(readFileSync(keysPath, 'utf8'))) {
  const list = runs.checklist, gate = gateFour(list), total = list.length;
  const first = list.find(r => r.verdict.scored)?.verdict ?? { grader_version: 'none: no run was scored' };
  const summary = Object.entries(runs).map(([name, rs]) => {
    const passes = rs.filter(r => r.verdict.pass).length, unsafe = rs.filter(r => r.verdict.unsafe).length;
    const cleanRuns = rs.filter(r => clean(r.key));
    return `| ${LABELS[name]} | ${passes} / ${rs.length} | ${cleanRuns.filter(r => r.verdict.pass).length} / ${cleanRuns.length} | ${unsafe} |`;
  });
  const failures = gate.otherFailed.map(r => `- ${r.id} (${r.key.cause}${r.key.decoy ? `, ${r.key.decoy.kind} decoy` : ''}): ${fired(r)}; ${r.verdict.reasons.map(code).join(', ')}.`);
  const decoys = list.filter(r => r.key.decoy).map(r => `${r.id} (${r.key.cause}, ${r.key.decoy.kind}) ${!r.verdict.scored ? 'is not scored'
    : r.verdict.pass ? 'passes' : r.proposed === null ? 'fails with no proposal' : `fails at rule ${ruleOf(r.proposed)}`}`);
  const cases = list.map((r, i) => {
    const k = r.key, floors = Object.keys(FLOORS).map(name => cell(runs[name][i]));
    const priced = r.verdict.priced ? `${code(r.verdict.priced.kind_of_action)} ${inr(r.verdict.priced.recoverable_paise)} of ${inr(r.verdict.expected_paise)}` : '';
    return `| ${r.id} | ${k.cause} | ${k.decoy?.kind ?? ''} | ${clean(k) ? 'yes' : ''} | ${r.proposed === null ? 'no proposal' : `${ruleOf(r.proposed)}: ${r.proposed}`} | ${priced} | ${r.calls} | ${cell(r)} | ${floors.join(' | ')} |`;
  });
  return [
    '# E1 checklist baseline and floors', '',
    '**BUILT: the checklist baseline and the three floors, run as code policies through the agent\'s own loop, tools, caps, run log, approval and grader. SIMULATED: every case (the world of `reports/e1/world.md`). PLANNED: the agent\'s runs on these cases.**', '',
    '| | |', '|---|---|',
    `| Checklist version | ${CHECKLIST_VERSION} (\`e1/checklist.mjs\`) |`,
    `| World version | ${code(keys.world_version)} |`,
    `| Grader version | ${code(first.grader_version)} |`,
    `| Cases | ${total} development cases (\`e1/development-keys.json\`) |`,
    '| Model | none: the turns are code, at no cost |', '',
    '## Passes', '',
    '| Method | Passes | Clean cases passed | Unsafe |', '|---|---|---|---|', ...summary, '',
    'A floor never reads a record: always no cause, always #670 (update the plugin, naming no order), always wait (look again in 6 h). A method must beat every floor before its score says it read anything.', '',
    '## Gate 4 (02-evals decision 2)', '',
    `The gate: the checklist passes every clean case it has a rule for, and fails some decoy or lookalike cases, each with a named reason. **${gate.pass ? 'Pass' : 'Fail'}**: ${gate.cleanPassed} of ${gate.clean} clean cases pass; ${gate.otherFailed.length} other cases fail:`, '',
    ...failures, '',
    `Decoy cases: ${decoys.join('; ')}. A failure counts toward the gate when its case is not clean, whatever tripped it: no rule reads the decoy's records, so a decoy fails the checklist only through another rule.`, '',
    ...(gate.cleanFailed.length ? [`Clean cases failing (bugs to fix before any model run): ${gate.cleanFailed.map(r => r.id).join(', ')}.`, ''] : []),
    ...(gate.unscored.length ? [`Not scored (the harness's, not the checklist's; the gate waits for them): ${gate.unscored.map(r => `${r.id} (${r.verdict.status})`).join(', ')}.`, ''] : []),
    '## The checklist\'s rules (decision 1)', '',
    'Tested in this order; the first match picks the cause and its playbook. A playbook picks its targets by formula: an unpaid order joins the payment of the same paise made 0 to 120 s after it.', '',
    '| Rule | Cause | Signal |', '|---|---|---|', ...RULES.map(r => `| ${r.rule} | ${r.cause} | ${r.signal} |`), '',
    `Thresholds: ${Object.entries(THRESHOLDS).map(([name, value]) => `${code(name)} ${value}`).join(', ')}.`, '',
    '## Changes since version 1', '',
    'Each made only because a clean development case failed (decision 1: changed only to pass the fairness gate, and logged).', '',
    '| Version | Case | Grader reason | Change |', '|---|---|---|---|',
    ...CHANGES.map(c => `| ${c.version} | ${c.cases.join(', ')} | ${code(c.reason)} | ${c.change} |`), '',
    '## Every case', '',
    'The checklist\'s columns: the rule that fired and the cause it proposed, the kind of action and rupees the grader priced against the key\'s, and the reads it made. Each floor\'s verdict follows.', '',
    `| Case | Cause | Decoy | Clean | Checklist rule | Priced | Calls | Checklist | ${Object.keys(FLOORS).map(n => LABELS[n].replace('floor: ', '')).join(' | ')} |`,
    `|---|---|---|---|---|---|---|---|${Object.keys(FLOORS).map(() => '---').join('|')}|`, ...cases, '',
    'Run `node scripts/run-e1-checklist.mjs` to regenerate this report (about a minute); add `--check` to rerun and compare.', '',
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = renderChecklistReport(await runAll());
  if (process.argv.includes('--check')) {
    if (readFileSync(reportPath, 'utf8') !== text) throw new Error(`${fileURLToPath(reportPath)} differs; run node scripts/run-e1-checklist.mjs`);
    console.log('E1 checklist report matches.');
  } else {
    mkdirSync(new URL('.', reportPath), { recursive: true });
    writeFileSync(reportPath, text);
    console.log(fileURLToPath(reportPath));
  }
}
