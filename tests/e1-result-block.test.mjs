import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { END, START, firstDifference, renderResultBlock, replaceBlock, thinPasses } from '../e1/result-block.mjs';
import { committedInputs, main } from '../scripts/e1-result-block.mjs';

// Ticket 31a: the result block is a pure function of committed files, `--check` fails a hand edit to any number in it,
// and the thin label follows the registered threshold (decision A: every agent pass line, development included).
const root = fileURLToPath(new URL('..', import.meta.url));
const inputs = committedInputs(), { prereg } = inputs;
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const block = readme.slice(readme.indexOf(START), readme.indexOf(END) + END.length);
const quiet = { log: () => {} };

// A run of a results file: case `c`, passing or not, thin or not.
const run = (c, pass, { thin = false, scored = true, unsafe = false, spent = 20000 } = {}) => ({ run_id: `${c}-r`, case_id: c,
  cause: 'plugin_670', now: '2026-11-20T10:00:00', scored, pass: scored ? pass : null, thin, unsafe, spent_micros: spent });
// `passes` passing runs, `thin` of them thin, plus `failing` failing thin runs, one case each.
const devRuns = (passes, thin, failing = 0) => [
  ...Array.from({ length: passes }, (_, i) => run(`dev-${i}`, true, { thin: i < thin })),
  ...Array.from({ length: failing }, (_, i) => run(`dev-f${i}`, false, { thin: true }))];
const devFile = runs => ({ batch: 'dev-1', set: 'development', method: 'agent', model: 'stub', last_run_at: '2026-12-10T00:00:00Z', runs });

test('the committed README holds exactly the block the committed files give', () => {
  main(['--check'], quiet);
  assert.equal(replaceBlock(readme, renderResultBlock(inputs)), readme);
});

test('--check fails a hand edit to any number in the block, naming its line', () => {
  const numbers = [...block.matchAll(/\d+/g)];
  assert.ok(numbers.length >= 10, 'the block holds the scoreboard figures, the alpha and the hash');
  for (const m of numbers) {
    const at = readme.indexOf(block) + m.index, edited = readme.slice(0, at) + (m[0][0] === '9' ? '8' : '9') + readme.slice(at + 1);
    assert.ok(firstDifference(edited, readme), `an edit to ${m[0]} at ${m.index} went unseen`);
  }
  // End to end, on a copy: checklist 14/16 typed as 15/16.
  const dir = mkdtempSync(join(tmpdir(), 'e1-result-block-'));
  try {
    const copy = join(dir, 'README.md'), line = block.split('\n').find(l => l.includes('checklist v'));
    writeFileSync(copy, readme.replace(line, line.replace(/checklist v(\d+) (\d+)\//, (_, v, k) => `checklist v${v} ${Number(k) + 1}/`)));
    assert.throws(() => main(['--check', '--readme', copy], quiet), /line \d+ is not what the result block generates/);
    main(['--readme', copy], quiet);
    main(['--check', '--readme', copy], quiet);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the same inputs give the same bytes under another time zone and locale', () => {
  const env = { ...process.env, TZ: 'Pacific/Kiritimati', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' };
  const child = spawnSync(process.execPath, [join(root, 'scripts/e1-result-block.mjs'), '--check'], { env, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(renderResultBlock(inputs), renderResultBlock(structuredClone(inputs)));
});

test('before development batch 1 the block shows no agent figure', () => {
  assert.match(block, /\*\*Result: not yet\.\*\*/);
  assert.match(block, /No agent run yet/);
  assert.doesNotMatch(block, /Agent, batch|pass\^3 \d|thin passes/);
  assert.ok(block.includes(inputs.preregHash));
});

test('the thin label shows above 10% of passing runs, not at 10%, and a thin failing run never counts', () => {
  assert.equal(prereg.thin.label_when_share_above, 0.1);
  assert.equal(thinPasses(devRuns(10, 1), prereg).labelled, false);
  assert.equal(thinPasses(devRuns(10, 2), prereg).labelled, true);
  assert.equal(thinPasses(devRuns(10, 1, 5), prereg).labelled, false);
  assert.equal(thinPasses([], prereg).labelled, false);
  const at = runs => renderResultBlock({ ...inputs, results: [devFile(runs)] });
  assert.doesNotMatch(at(devRuns(10, 1)), /partly on thin evidence/);
  assert.match(at(devRuns(10, 2)), /thin passes 2 of 10 \(partly on thin evidence\)/);
});

test('a development batch adds an agent line, labelled development, with its cost and no headline', () => {
  const text = renderResultBlock({ ...inputs, results: [devFile([...devRuns(3, 0), run('dev-x', null, { scored: false, spent: 40000 })])] });
  assert.match(text, /\*\*Result: not yet\.\*\*/);
  assert.match(text, /16 simulated cases the agent was tuned on/);
  assert.match(text, /Agent, batch `dev-1` \(stub, 4 runs\): pass\^3 3\/4 \(95% CI \d+% to \d+%\) · thin passes 0 of 3 · 1 runs not scored/);
  assert.match(text, /measured \$0\.0250 per run, \$0\.0333 per passing run · not yet reconciled/);
  assert.doesNotMatch(text, /No agent run yet|PLANNED: the agent's runs/);
  const later = renderResultBlock({ ...inputs, results: [devFile(devRuns(3, 0))], corrections: [{ at: '2026-12-11T09:00:00Z' }] });
  assert.match(later, /reconciled with the provider's usage page on 2026-12-11/);
});

// Held-out results files: every method on the same `n` cases, the first `k` of them passing.
const heldFiles = (agent, checklist, n = 28, { unscored = false } = {}) => [['agent', agent], ['checklist', checklist],
  ['no_cause', 0], ['always_670', 0], ['always_wait', 0]].map(([method, k]) => ({ batch: `held-${method}`, set: 'held_out', method,
  model: 'stub', last_run_at: '2026-12-20T00:00:00Z',
  runs: Array.from({ length: n }, (_, i) => run(`held-${i}`, i < k, { scored: !(unscored && method === 'agent' && i === 0) })) }));
const headlineOf = results => renderResultBlock({ ...inputs, results, sealedDate: '16 Dec 2026' }).split('\n')[2];

test('the numbers choose the template, and line 4 always says when the bar was sealed', () => {
  assert.match(headlineOf(heldFiles(26, 14)), /^\*\*Result:\*\* 26 vs 14 of 28 \(p = [\d.e-]+\)\.$/);
  assert.match(headlineOf(heldFiles(15, 14)), /^\*\*Result:\*\* 15 vs 14 of 28 \(p = 0\.\d{3}\)\. 28 cases can't separate this from chance\.$/);
  assert.match(headlineOf(heldFiles(14, 14)), /^\*\*Result:\*\* 14 vs 14 of 28 \(p = 1\.000\)\. 28 cases can't separate this from chance\.$/);
  assert.match(headlineOf(heldFiles(10, 14)), /^\*\*Result:\*\* The checklist beat the agent: 14 vs 10 of 28\.$/);
  assert.match(headlineOf(heldFiles(0, 0, 28, { unscored: true })), /^\*\*Result: not yet\.\*\* 1 held-out case\(s\) have a run not scored/);
  assert.match(renderResultBlock({ ...inputs, results: heldFiles(26, 14), sealedDate: '16 Dec 2026' }),
    /This bar was set and sealed by hash on 16 Dec 2026, before any held-out run\./);
  assert.throws(() => renderResultBlock({ ...inputs, results: heldFiles(26, 14) }), /date the cases were sealed/);
});

test('the held-out headline carries the thin label when its passing runs cross the threshold', () => {
  const files = heldFiles(26, 14);
  files[0].runs.slice(0, 3).forEach(r => { r.thin = true; });
  assert.match(headlineOf(files), /Partly on thin evidence: 3 of 26 passing runs never saw the decisive evidence\.$/);
});

test('a README without its markers, or with two, is refused', () => {
  const blockText = renderResultBlock(inputs);
  assert.throws(() => replaceBlock('# no markers\n', blockText), /once each and in that order/);
  assert.throws(() => replaceBlock(`${START}\n${END}\n${START}\n${END}\n`, blockText), /once each/);
  assert.throws(() => replaceBlock(`${END}\n${START}\n`, blockText), /in that order/);
});
