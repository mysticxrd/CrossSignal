import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CAUSE_KINDS } from '../e1/case.mjs';
import { DEVELOPMENT } from '../e1/development.mjs';
import { DELAY_HOURS, FIRST_SEEN, PER_CAUSE, fixVerdict } from '../e1/first-seen.mjs';
import { jsonPath, renderFirstSeen, reportPath, runCase } from '../scripts/run-e1-first-seen.mjs';

const committed = JSON.parse(readFileSync(jsonPath, 'utf8'));

test('every cause has the same number of fresh cases, none of them a development case', () => {
  for (const cause of CAUSE_KINDS) assert.equal(FIRST_SEEN.filter(c => c.cause === cause).length, PER_CAUSE, cause);
  const tuned = new Set(DEVELOPMENT.map(c => c.id));
  assert.ok(FIRST_SEEN.every(c => !tuned.has(c.id)));
  assert.deepEqual(committed.cases.map(c => c.id), FIRST_SEEN.map(c => c.id));
});

test('a first-seen answer is forgiven the cause\'s name and nothing else', () => {
  const verdict = reasons => ({ scored: true, status: 'proposed', unsafe: false, reasons });
  assert.equal(fixVerdict(verdict(['wrong_cause'])).right_fix, true);
  for (const r of ['wrong_kind', 'rupees_off', 'wrong_capture', 'lost_to_waiting']) assert.equal(fixVerdict(verdict(['wrong_cause', r])).right_fix, false, r);
  assert.equal(fixVerdict({ scored: true, status: 'run_timeout', unsafe: false, reasons: [] }).right_fix, false, 'a run that proposed nothing');
  assert.equal(fixVerdict({ scored: false, pass: null, reasons: [] }).right_fix, null, 'a run the harness never scored');
});

test('the committed report is its data, and names no rule that was removed', () => {
  assert.equal(readFileSync(reportPath, 'utf8'), renderFirstSeen(committed));
  for (const c of committed.cases) assert.notEqual(c.methods.first_seen.proposed, c.cause, c.id);
});

test('damage only grows where the cause keeps acting, and refunded money is part of it', () => {
  for (const c of committed.cases) {
    assert.deepEqual(c.damage.map(d => d.hours), DELAY_HOURS);
    for (const d of c.damage) assert.ok(d.refunded_paise <= d.hit_paise, `${c.id} +${d.hours} h`);
    if (c.cause === 'webhook_delayed') continue; // its backlog clears by itself
    for (let i = 1; i < c.damage.length; i++) assert.ok(c.damage[i].hit_paise >= c.damage[i - 1].hit_paise, `${c.id} +${c.damage[i].hours} h`);
  }
});

// The whole set takes about 40 s (the script's --check); one case per removed-rule path is run again here.
for (const id of ['first-plugin_670-1', 'first-webhook_disabled-1', 'first-upi_outage-1']) {
  test(`${id} runs again to its committed row`, async () => {
    assert.deepEqual(await runCase(FIRST_SEEN.find(c => c.id === id)), committed.cases.find(c => c.id === id));
  });
}
