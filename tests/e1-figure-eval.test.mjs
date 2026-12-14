// Ticket 45E: the figure check on held-apart evidence and blind wording, and the saved-log stress test.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { evaluate, renderReport, SET_PATH, TOOLS } from '../e1/figure-eval.mjs';
import { unsupportedFigures, verifiesMoved } from '../e1/figures.mjs';
import { stress } from '../scripts/e1-figures.mjs';

const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const at = path => new URL(path, import.meta.url);
const result = evaluate();

test('the evidence and the sentences were frozen before scoring and are unchanged', () => {
  assert.equal(sha(SET_PATH), '8bceb67df1da18cc6504bae3a42ab92a77ae7e944aebf3e7bc1529104007ba68');
  assert.equal(sha(at('../e1/figure-eval/templates.json')), '87ae7b240c0f478933b7ffb3d712f332dc14db86cf1d59f5819af3952700423c');
  const { cases } = JSON.parse(readFileSync(SET_PATH, 'utf8'));
  assert.deepEqual(cases.map(c => c.id), ['fe-01', 'fe-02', 'fe-03', 'fe-04', 'fe-05', 'fe-06', 'fe-07', 'fe-08']);
  for (const c of cases) {
    assert.deepEqual(c.results.map(r => r.tool), TOOLS);
    assert.deepEqual(c.stale.map(r => r.tool), TOOLS);
  }
});

test('the committed report is what the scoring gives', () => {
  assert.equal(readFileSync(at('../reports/e1/figure-eval.md'), 'utf8'), renderReport(result));
});

test('the claim path: right claims resolve to the recount, broken ones are refused, typed numbers are never verified', () => {
  const group = g => result.claims.filter(i => i.group === g);
  assert.ok(group('right').length > 0 && group('right').every(i => i.resolved && i.agrees));
  assert.ok(group('broken').every(i => !i.resolved && i.reason));
  assert.ok(group('relabelled').every(i => i.resolved && i.agrees));
  assert.ok(group('typed').length > 0 && group('typed').every(i => i.found && i.marked && i.typedOutcome !== 'verified'));
  assert.ok(group('shortening').every(i => i.refused));
});

test('the prose check never verifies a figure whose report is missing or older', () => {
  const missing = result.prose.filter(i => i.missing);
  assert.ok(missing.length > 0 && missing.every(i => i.outcome === 'unable to verify'));
  assert.equal(result.prose.filter(i => i.wrongSource).length, 0);
});

test('the stress test: a moved value is retried through the same outcome rule, and counted as covered only when verified as written', () => {
  const report = { tool: 'store_revenue', arguments: '{}', text: JSON.stringify({ result: {
    window: { from: '2026-11-09 00:00:00', to: '2026-11-10 00:00:00' },
    rows: [{ orders: 'paid', window: { count: 70, inr: 800 }, week_before: { count: 100, inr: 1000 } }] }, as_of: '2026-11-10 00:00:00' }) };
  const input = { proposal: { summary: 'Paid revenue fell 20% on the week.' }, results: [report] };
  const [fig] = unsupportedFigures(input).figures;
  assert.equal(fig.outcome, 'verified');
  assert.equal(verifiesMoved(fig, 20), true);
  assert.equal(verifiesMoved(fig, 22), false);
  assert.throws(() => verifiesMoved({ ...fig }, 20), /not a copy/);
  const by = stress(input)['percent, exact'];
  assert.ok(by.tried > 0);
  assert.deepEqual([by.outcome, by.covered, by.coveredOutcome], [0, by.tried, 0]);
  assert.deepEqual(stress({ ...input, proposal: { summary: 'Paid revenue fell 25% on the week.' } })['percent, exact'].covered, 0);
});
