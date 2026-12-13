// Ticket 02 of e1-mistake-types: docs/mistake-types.md is held to its shape. Every type names checks the report
// runs (e1/calls.mjs CHECKS), and every place names its evidence and its fix's kind, so the list can't drift from
// the report or carry an entry with nothing behind it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { CHECKS } from '../e1/calls.mjs';

const text = readFileSync(new URL('../docs/mistake-types.md', import.meta.url), 'utf8');
const KINDS = new Set(['prompt', 'code', 'open']);
// A run id, a batch, a probe, a PR or a commit: something a reader can open.
const EVIDENCE = /judge-probe-\d{4}-\d{2}-\d{2}-\d{2}|\bdev-\d+\b|\bPR \d+\b|\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b|\bB01\b/;

// A place's case (ticket 03), or why it is not one. A test case names its file and test, and the test must exist, so
// a renamed or deleted test fails here instead of leaving a fix unguarded. A report case names report checks. A code
// fix must name a test; a prompt fix or an open place may name either.
const TEST_CASE = /^`(tests\/[\w.-]+\.test\.mjs)` · (.+)$/, REPORT_CASE = /^report: ((?:`[a-z_]+`(?:, )?)+) over the next development batch$/;
function caseProblem(kind, cell) {
  const named = cell.match(TEST_CASE);
  if (named) {
    const file = new URL(`../${named[1]}`, import.meta.url);
    if (!existsSync(file)) return `${named[1]} does not exist`;
    const source = readFileSync(file, 'utf8'), title = named[2].replaceAll("'", "\\'");
    // At the start of a line, so a commented-out test does not count as a guard.
    return source.split('\n').some(line => line.startsWith(`test('${title}'`)) ? null : `${named[1]} has no test named "${named[2]}"`;
  }
  const report = cell.match(REPORT_CASE);
  if (!report) return 'names neither a test nor a report check';
  if (kind === 'code') return 'a code fix needs an offline test, not a report check';
  const unknown = [...report[1].matchAll(/`([a-z_]+)`/g)].map(m => m[1]).filter(c => !CHECKS.includes(c));
  return unknown.length ? `${unknown.join(', ')} not a report check` : null;
}

// The mistake types: every `## ` section but the one for flags not yet read.
function parseTypes(markdown) {
  return markdown.split(/^## /m).slice(1).map(section => {
    const [heading, ...lines] = section.split('\n');
    const checkLine = lines.find(l => l.startsWith('- **Check:**')) ?? '';
    const places = lines.filter(l => l.startsWith('| ') && !l.startsWith('| Place') && !l.startsWith('|---'))
      .map(l => l.split('|').slice(1, -1).map(cell => cell.trim()));
    return { name: heading.trim(), checks: [...checkLine.matchAll(/`([a-z_]+)`/g)].map(m => m[1]), places };
  }).filter(t => t.name !== 'Flagged, not yet a type');
}

test('the list holds the three seeded mistake types', () => {
  assert.deepEqual(parseTypes(text).map(t => t.name),
    ['No stopping point', 'A rule the model can\'t see', 'Aims at a limit and lands over it']);
});

test('every type names at least one check, and every check is one the report runs', () => {
  for (const type of parseTypes(text)) {
    assert.ok(type.checks.length > 0, `${type.name}: no check`);
    for (const check of type.checks) assert.ok(CHECKS.includes(check), `${type.name}: ${check} is not a report check`);
  }
});

test('every place has evidence a reader can open, a fix, a kind and a case', () => {
  for (const type of parseTypes(text)) {
    assert.ok(type.places.length > 0, `${type.name}: no place`);
    for (const [place, seen, fix, kind, saved, ...rest] of type.places) {
      assert.equal(rest.length, 0, `${type.name} / ${place}: expected five columns`);
      assert.equal(caseProblem(kind, saved ?? ''), null, `${type.name} / ${place}: case ${saved}`);
      assert.match(seen, EVIDENCE, `${type.name} / ${place}: no run id, batch, PR or commit`);
      assert.ok(fix, `${type.name} / ${place}: no fix`);
      assert.ok(KINDS.has(kind), `${type.name} / ${place}: kind ${kind} is not prompt, code or open`);
    }
  }
});

test('the parser refuses what the list must not hold', () => {
  const bad = parseTypes('## Made up\n\n- **Check:** `gut_feeling`\n\n| Place | Seen in | Fix | Kind |\n|---|---|---|---|\n| Somewhere | about 1234567 orders | none | maybe |\n');
  assert.equal(CHECKS.includes(bad[0].checks[0]), false);
  assert.doesNotMatch(bad[0].places[0][1], EVIDENCE);
  assert.equal(KINDS.has(bad[0].places[0][3]), false);
  // A code fix guarded by nothing, by a report check alone, or by a test that is not there.
  assert.equal(caseProblem('code', 'none'), 'names neither a test nor a report check');
  assert.equal(caseProblem('code', 'report: `cut_off` over the next development batch'), 'a code fix needs an offline test, not a report check');
  assert.equal(caseProblem('code', '`tests/e1-shorten.test.mjs` · a test nobody wrote'), 'tests/e1-shorten.test.mjs has no test named "a test nobody wrote"');
  assert.equal(caseProblem('code', '`tests/no-such.test.mjs` · anything'), 'tests/no-such.test.mjs does not exist');
  assert.equal(caseProblem('prompt', 'report: `gut_feeling` over the next development batch'), 'gut_feeling not a report check');
  // A title with an apostrophe is found as the source spells it.
  assert.equal(caseProblem('code', "`tests/e1-shorten.test.mjs` · the shortener's limit is propose's, and only a summary-only refusal is shortened"), null);
});
