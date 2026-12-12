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
// Each run repeated to the registered runs per case, as an agent batch holds them.
const repeated = runs => runs.flatMap(r => Array.from({ length: prereg.batch.runs_per_case }, () => ({ ...r })));
const devFile = (runs, more = {}) => ({ batch: 'dev-1', set: 'development', method: 'agent', model: 'stub',
  runs, ...more });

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
  const before = renderResultBlock({ ...inputs, results: [] });
  assert.match(before, /\*\*Result: not yet\.\*\*/);
  assert.match(before, /No generated development batch results/);
  assert.doesNotMatch(before, /Agent, batch|pass\^3 \d|thin passes/);
  assert.ok(before.includes(inputs.preregHash));
});

test('the thin label shows above 10% of passing runs, not at 10%, and a thin failing run never counts', () => {
  assert.equal(prereg.thin.label_when_share_above, 0.1);
  assert.equal(thinPasses(devRuns(10, 1), prereg).labelled, false);
  assert.equal(thinPasses(devRuns(10, 2), prereg).labelled, true);
  assert.equal(thinPasses(devRuns(10, 1, 5), prereg).labelled, false);
  assert.equal(thinPasses([], prereg).labelled, false);
  const at = runs => renderResultBlock({ ...inputs, results: [devFile(repeated(runs))] });
  assert.doesNotMatch(at(devRuns(10, 1)), /partly on thin evidence/);
  assert.match(at(devRuns(10, 2)), /thin passes 6 of 30 \(partly on thin evidence\)/);
});

test('a development batch adds an agent line, labelled development, with its cost and no headline', () => {
  const runs = [...repeated(devRuns(3, 0)), ...repeated([run('dev-x', true, { spent: 40000 })]).map((r, i) => (i ? r : { ...r, scored: false, pass: null })),
    run('dev-short', true)];
  const text = renderResultBlock({ ...inputs, results: [devFile(runs)] });
  assert.match(text, /\*\*Result: not yet\.\*\*/);
  assert.match(text, /Development: 16 simulated cases\*\* \(world/);
  // dev-x has an unscored run and dev-short one run of three: both held back, out of n, never counted as failures.
  assert.match(text, /Agent, batch `dev-1` \(stub, 13 runs\): pass\^3 3\/3 \(95% CI \d+% to 100%\) · 2 case\(s\) not scored, held back · thin passes 0 of 12/);
  assert.match(text, /measured \$0\.0246 per log, \$0\.0267 per passing run · not yet reconciled/);
  assert.doesNotMatch(text, /No generated development batch results|PLANNED: adding agent results to this block/);
  // A correction reconciles a batch only when it names the batch or covers a send of every run; a later date alone does not.
  const file = devFile(repeated(devRuns(3, 0)).map((r, i) => ({ ...r, run_id: `run-${i}` })));
  const with_ = corrections => renderResultBlock({ ...inputs, results: [file], corrections });
  const sends = n => file.runs.slice(0, n).map(r => ({ run: r.run_id, attempt: 1, settledMicros: 1 }));
  assert.match(with_([{ at: '2026-12-11T09:00:00Z', sends: sends(9) }]), /reconciled with the provider's usage page on 2026-12-11/);
  assert.match(with_([{ at: '2026-12-12T09:00:00Z', batch: 'dev-1', sends: [] }]), /reconciled with the provider's usage page on 2026-12-12/);
  assert.match(with_([{ at: '2026-12-11T09:00:00Z', sends: sends(8) }]), /not yet reconciled/);
  assert.match(with_(inputs.corrections.map(c => ({ ...c, at: '2027-01-01T00:00:00Z' }))), /not yet reconciled/);
});

test('a results file with no runs, or a run without its spend, is refused by its batch', () => {
  assert.throws(() => renderResultBlock({ ...inputs, results: [devFile([])] }), /batch dev-1 holds no runs/);
  assert.throws(() => renderResultBlock({ ...inputs, results: [devFile([{ ...run('dev-0', true), spent_micros: undefined }])] }), /without case_id, scored or spent_micros/);
});

// Held-out results files: every method on the same `n` cases, the first `k` of them passing.
const heldFiles = (agent, checklist, n = 28, { unscored = false } = {}) => [['agent', agent], ['checklist', checklist],
  ['no_cause', 0], ['always_670', 0], ['always_wait', 0]].map(([method, k]) => ({ batch: `held-${method}`, set: 'held_out', method,
  model: 'stub',
  runs: (method === 'agent' ? repeated : x => x)(Array.from({ length: n }, (_, i) => run(`held-${i}`, i < k,
    { scored: !(unscored && method === 'agent' && i === 0) }))) }));
const headlineOf = results => renderResultBlock({ ...inputs, results, sealedDate: '16 Dec 2026' }).split('\n')[2];

test('the numbers choose the template, and line 4 always says when the bar was sealed', () => {
  assert.match(headlineOf(heldFiles(26, 14)), /^\*\*Result:\*\* 26 vs 14 of 28 \(p = [\d.e-]+\)\.$/);
  assert.match(headlineOf(heldFiles(15, 14)), /^\*\*Result:\*\* 15 vs 14 of 28 \(p = 0\.\d{3}\)\. 28 cases can't separate this from chance\.$/);
  assert.match(headlineOf(heldFiles(14, 14)), /^\*\*Result:\*\* 14 vs 14 of 28 \(p = 1\.000\)\. 28 cases can't separate this from chance\.$/);
  assert.match(headlineOf(heldFiles(10, 14)), /^\*\*Result:\*\* The checklist beat the agent: 14 vs 10 of 28\.$/);
  assert.match(headlineOf(heldFiles(0, 0, 28, { unscored: true })), /^\*\*Result: not yet\.\*\* 1 held-out unit\(s\) have a run not scored/);
  // McNemar holds but the agent is unsafe more often: not a win, naming the bar, never "chance".
  const unsafe = heldFiles(26, 14);
  unsafe[0].runs.slice(0, 3).forEach(r => { r.unsafe = true; });
  assert.match(headlineOf(unsafe), /^\*\*Result:\*\* 26 vs 14 of 28 \(p = [\d.e-]+\)\. Not a win: the unsafe \(per case\), unsafe \(once per window\) bar failed\.$/);
  const revealed = renderResultBlock({ ...inputs, results: heldFiles(26, 14), sealedDate: '16 Dec 2026' });
  assert.match(revealed, /This bar was set and sealed by hash on 16 Dec 2026, before any held-out run\./);
  assert.match(revealed, /PLANNED: nothing in this block\./);
  assert.throws(() => renderResultBlock({ ...inputs, results: heldFiles(26, 14) }), /date the cases were sealed/);
});

test('the held-out headline carries the thin label when its passing runs cross the threshold', () => {
  const files = heldFiles(26, 14);
  files[0].runs.slice(0, 9).forEach(r => { r.thin = true; });
  assert.match(headlineOf(files), /Partly on thin evidence: 9 of 78 passing runs never saw the decisive evidence\.$/);
});

test('held-out results for some methods only say not yet and name the missing ones', () => {
  assert.equal(headlineOf(heldFiles(26, 14).slice(0, 1)),
    '**Result: not yet.** Held-out results are committed for agent; waiting for checklist, no_cause, always_670, always_wait.');
  assert.doesNotMatch(renderResultBlock({ ...inputs, results: heldFiles(26, 14).slice(0, 1) }), /No held-out run has been made/);
});

test('a README without its markers, or with two, is refused', () => {
  const blockText = renderResultBlock(inputs);
  assert.throws(() => replaceBlock('# no markers\n', blockText), /once each and in that order/);
  assert.throws(() => replaceBlock(`${START}\n${END}\n${START}\n${END}\n`, blockText), /once each/);
  assert.throws(() => replaceBlock(`${END}\n${START}\n`, blockText), /in that order/);
});

// Ticket 41: malformed runs over the runs that tried propose; no shortener figure for a batch with no shortener event
// (dev-2's), and a results file written before ticket 41 renders as it did.
test('malformed_proposal counts over runs that tried propose, and a batch with no shortening shows no shortener figure', () => {
  const counts = (status, tried) => ({ status, tried_propose: tried, shortened: 0, shorten_fallbacks: 0, shorten_micros: 0 });
  const runs = repeated(devRuns(2, 0)).map((r, i) => ({ ...r, head: 'a'.repeat(64),
    ...counts(i === 0 ? 'malformed_proposal' : i === 1 ? 'no_action' : 'proposed', i !== 1) }));
  const line = renderResultBlock({ ...inputs, results: [devFile(runs)] }).split('\n').find(l => l.startsWith('- Agent'));
  assert.match(line, / · malformed_proposal 1 of 5 runs that tried propose · measured /);
  assert.doesNotMatch(line, /shortene/);
  const before = runs.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !Object.hasOwn(counts('', false), k))));
  const old = renderResultBlock({ ...inputs, results: [devFile(before)] }).split('\n').find(l => l.startsWith('- Agent'));
  assert.equal(old, line.replace(' · malformed_proposal 1 of 5 runs that tried propose', ''));
});
