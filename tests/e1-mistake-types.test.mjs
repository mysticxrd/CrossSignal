// Ticket 02 of e1-mistake-types: docs/mistake-types.md is held to its shape. Every type names checks the report
// runs (e1/calls.mjs CHECKS), and every place names its evidence and its fix's kind, so the list can't drift from
// the report or carry an entry with nothing behind it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CHECKS } from '../e1/calls.mjs';

const text = readFileSync(new URL('../docs/mistake-types.md', import.meta.url), 'utf8');
const KINDS = new Set(['prompt', 'code', 'open']);
// A run id, a batch, a probe, a PR or a commit: something a reader can open.
const EVIDENCE = /judge-probe-\d{4}-\d{2}-\d{2}-\d{2}|\bdev-\d+\b|\bPR \d+\b|\b(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b|\bB01\b/;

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

test('every place has evidence a reader can open, a fix, and a kind', () => {
  for (const type of parseTypes(text)) {
    assert.ok(type.places.length > 0, `${type.name}: no place`);
    for (const [place, seen, fix, kind, ...rest] of type.places) {
      assert.equal(rest.length, 0, `${type.name} / ${place}: expected four columns`);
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
});
