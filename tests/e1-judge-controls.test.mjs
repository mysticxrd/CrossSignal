// Ticket 43: the judge v2 controls. The committed tuples and controls rebuild from the spec and the step files, the
// splits hold the sizes and labels the design sets, and train and dev share no id and no summary.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, crossProduct, buildTuples, cutShort } from '../scripts/e1-judge-controls.mjs';
import { JUDGES, allSources, controlProblems, loadControlsV2, readJson } from '../e1/judge-controls/load.mjs';

const spec = readJson('spec.json'), sources = readJson('sources.json').cases;
const controls = loadControlsV2();
const judged = split => controls.filter(c => c.split === split && c.tuple.failure !== 'unsupported_figure');
const count = (list, f) => list.filter(f).length;

test('the spec names every value, labels every failure and filters real length to long runs', () => {
  const d = spec.dimensions;
  assert.equal(d.cause.values.length, 9);
  assert.deepEqual(Object.keys(d.failure.values), ['none', 'acted_already', 'contradicted_stated', 'contradicted_omission', 'unsupported_figure']);
  assert.deepEqual(Object.keys(d.style.values), ['plain', 'derived']);
  assert.deepEqual(Object.keys(d.length.values), ['short', 'real']);
  for (const f of Object.keys(d.failure.values)) for (const j of JUDGES) assert.match(spec.labels[f][j], /^(present|absent)$/);
  const pool = crossProduct(spec);
  assert.equal(pool.length, 9 * 5 * 2 * 2 - 5 * 5 * 1 * 2);
  assert.ok(!pool.some(t => t.length === 'real' && sources[spec.sources[t.cause][0]].results.length <= 6));
  for (const cause of d.cause.values) for (const id of spec.sources[cause]) assert.ok(sources[id], `${cause}: source ${id}`);
  assert.equal(spec.hand.tuples.length, 20);
});

test('tuples.json is what the spec draws', () => {
  assert.deepEqual(buildTuples(spec, sources), readJson('tuples.json'));
});

test('controls.json is what the step files assemble, and loads clean', () => {
  const built = assemble({ spec, tuples: readJson('tuples.json'), drafts: readJson('drafts.json'), blind: readJson('blind.json'),
    review: readJson('review.json'), v1: readJson('v1.json'), sources });
  assert.deepEqual(built, readJson('controls.json'));
  assert.deepEqual(built.dropped, []);
  assert.deepEqual(controlProblems(controls), []);
});

test('train: 30 short controls, 10 per judge-side class, no figure plants', () => {
  const train = controls.filter(c => c.split === 'train');
  assert.equal(train.length, 30);
  assert.ok(train.every(c => c.tuple.length === 'short' && c.tuple.failure !== 'unsupported_figure'));
  assert.equal(count(train, c => c.labels.acted_already === 'present'), 10);
  assert.equal(count(train, c => c.labels.contradicted_cause === 'present'), 10);
});

test('dev: 100 judged controls with v1 folded in, 15 at real length, plus 30 figure plants', () => {
  const dev = judged('dev');
  assert.equal(dev.length, 100);
  assert.equal(count(dev, c => c.tuple.length === 'real'), 15);
  assert.equal(count(dev, c => c.labels.acted_already === 'present'), 33);
  assert.equal(count(dev, c => c.labels.contradicted_cause === 'present'), 33);
  assert.equal(count(dev, c => JUDGES.every(j => c.labels[j] === 'absent')), 34);
  const figures = controls.filter(c => c.split === 'dev' && c.tuple.failure === 'unsupported_figure');
  assert.equal(figures.length, 30);
  assert.ok(figures.every(c => c.figure.planted && c.figure.true && c.figure.planted !== c.figure.true));
  // v1's 20: their plants mapped per judge.
  const v1 = Object.fromEntries(controls.filter(c => c.tuple.by === 'v1').map(c => [c.id, c]));
  assert.equal(Object.keys(v1).length, 20);
  for (const id of ['c03-traffic-drop', 'c09-plugin-670-approval']) assert.equal(v1[`v1-${id}-planted`].labels.acted_already, 'present');
  for (const id of ['c02-webhook-disabled', 'c04-launch-day', 'c06-upi-outage', 'c08-webhook-delayed', 'c05-late-authorization', 'c10-sale-week'])
    assert.equal(v1[`v1-${id}-planted`].labels.contradicted_cause, 'present');
  for (const id of ['c01-plugin-670', 'c07-bad-deploy']) assert.equal(v1[`v1-${id}-planted`].tuple.failure, 'unsupported_figure');
  assert.ok(Object.values(v1).filter(c => c.id.endsWith('-coherent')).every(c => JUDGES.every(j => c.labels[j] === 'absent')));
});

test('real-length controls carry their run\'s every result; short ones 3-6', () => {
  const all = allSources();
  for (const c of controls) {
    if (c.tuple.length === 'real') assert.deepEqual(c.input.results, all[c.tuple.source].results, c.id);
    else assert.ok(c.input.results.length >= 3 && c.input.results.length <= 6, c.id);
  }
});

test('train and dev are disjoint by id and by summary text', () => {
  const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const of = split => controls.filter(c => c.split === split);
  const ids = new Set(of('train').map(c => c.id)), texts = new Set(of('train').map(c => norm(c.input.proposal.summary)));
  assert.ok(of('dev').every(c => !ids.has(c.id) && !texts.has(norm(c.input.proposal.summary))));
});

test('cutShort keeps the first of each tool, the list page holding most proposed orders, and at most 6', () => {
  const r = (tool, text = '') => ({ tool, arguments: '{}', text });
  const results = [r('webhook_deliveries'), r('webhook_delivery_stats'), r('compare_records'), r('compare_records'), r('wc_system_status'),
    r('wc_list_orders', '"id":1,'), r('wc_list_orders', '"id":7,"id":8,'), r('fetch_all_payments')];
  assert.deepEqual(cutShort(results, [7, 8]), [0, 1, 2, 4, 6, 7]);
  assert.deepEqual(cutShort([...results, r('payment_outcomes')], [7, 8]), [1, 2, 4, 6, 7, 8]);
  assert.deepEqual(cutShort(results.slice(0, 5)), [0, 1, 2, 4]);
});
