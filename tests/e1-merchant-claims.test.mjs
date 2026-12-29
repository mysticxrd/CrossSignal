// Evidence explorer, ticket 02: what a reader can select, and what each label may say. Fictional and offline.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { claimHtml, evidenceHtml } from '../e1/merchant-evidence-html.mjs';
import { merchantEvidence } from '../e1/merchant-evidence.mjs';
import { CALLS, claim, investigation, order, PAY, PAY2, PRIVATE, RAZORPAY_ORDER, REPORT } from './fixtures/e1-evidence.mjs';

const calls = [...CALLS, REPORT], NOW = '2026-12-04 14:00:00';
const pick = (evidence, id) => evidence.claims.find(c => c.id === id);
const labels = (evidence, kind) => Object.fromEntries(evidence.claims.filter(c => c.kind === kind).map(c => [c.id, c.label]));

test('an explanation stays inferred with every citation found, with none found and with none made', t => {
  for (const cite of [[PAY, 'order:41', 'deploy:7'], [PAY2, 'order:99'], []]) {
    const evidence = merchantEvidence(investigation(t, { cite, side: [cite], cause_note: 'A fictional note' }));
    assert.deepEqual(labels(evidence, 'explanation'), { cause: 'inferred', summary: 'inferred', cause_note: 'inferred', 'side_finding:1': 'inferred' });
    for (const id of ['cause', 'summary', 'cause_note', 'side_finding:1']) {
      const html = claimHtml(evidence, id);
      assert.match(html, /<strong>Inferred<\/strong>: .*No code verified it, whatever records it cites/);
      assert.doesNotMatch(html, /<strong>(Recorded|Calculated)/);
    }
  }
  const [none, other] = ['none', 'other'].map(cause => claimHtml(merchantEvidence(investigation(t, { cause })), 'cause'));
  assert.match(none, /Cause named: nothing changed/);
  assert.match(other, /Cause named: unclear/);
});

test('a figure is calculated only when code can work it out, and one the investigation typed is unchecked', t => {
  const evidence = merchantEvidence(investigation(t, { calls, claims: [claim('c1'), claim('c2', 'refunded'), claim('c3', 'failed')],
    summary: 'Captures: {c1}, {c2}, {c7} and 45% more.', side: [{ summary: 'Another 12 orders, and {c1}.', evidence_ids: [] }] }));
  assert.match(claimHtml(merchantEvidence(investigation(t, { calls, cite: [], claims: [claim('c1')], summary: '{c1}.' })), 'c1'),
    /No individual record was cited beside this figure/);
  // c3 is in no text, so nobody can select it.
  assert.deepEqual(labels(evidence, 'figure'), { c1: 'calculated', c2: 'unknown', c7: 'unknown', 'typed:1': 'unchecked', 'typed:2': 'unchecked' });
  const fell = pick(evidence, 'c1');
  assert.match(fell.text, /^payments \(status captured\) fell 40% between .* to 60 from 100 /);
  assert.deepEqual([fell.report, fell.within], ['payment_outcomes', ['summary', 'side_finding:1']]);
  assert.deepEqual(['typed:1', 'typed:2'].map(id => [pick(evidence, id).text, pick(evidence, id).within]), [['45%', ['summary']], ['12', ['side_finding:1']]]);
  assert.match(claimHtml(evidence, 'c1'), /<strong>Calculated<\/strong>[\s\S]*Read from the payment outcomes report/);
  assert.match(claimHtml(evidence, 'c2'), /could not confirm[\s\S]*<strong>Unknown<\/strong>: Code could not work this figure out\. No row in the report matches/);
  assert.match(claimHtml(evidence, 'typed:1'), /<strong>Unchecked<\/strong>: .*No code backs it/);
  // A version 3 proposal carries no claims, so every figure in it was typed, even one that matches a report's row.
  const old = merchantEvidence(investigation(t, { calls, summary: 'Captures fell to 60.' }));
  assert.deepEqual(labels(old, 'figure'), { 'typed:1': 'unchecked' });
});

test('a figure the log records differently from its report withholds everything', t => {
  const run = tamper => merchantEvidence(investigation(t, { calls, claims: [claim('c1')], summary: 'So {c1}.', tamper }));
  assert.equal(run().status, 'ready');
  // A later edit to the renderer moves its version. What it wrote is what counts.
  assert.equal(run(made => ({ ...made, rendering: { ...made.rendering, version: 'older' } })).status, 'ready');
  const swap = (value, from, to) => JSON.parse(JSON.stringify(value).replaceAll(from, to));
  assert.deepEqual(run(made => ({ ...made, claims: swap(made.claims, '"current":60', '"current":61') })), { status: 'withheld' });
  assert.deepEqual(run(made => ({ ...made, rendering: swap(made.rendering, 'fell 40%', 'rose 40%') })), { status: 'withheld' });
  assert.deepEqual(run(made => ({ ...made, final: swap(made.final, 'fell 40%', 'fell 4%') })), { status: 'withheld' });
});

test('citations stay context for the investigation or its side finding, and missing ones are counted and named', t => {
  const evidence = merchantEvidence(investigation(t, { calls, claims: [claim('c1')], cite: [PAY, PAY2], summary: 'So {c1}.',
    side: [{ summary: 'Also 12 orders.', evidence_ids: ['order:41'] }] }));
  assert.deepEqual(['cause', 'summary', 'c1', 'side_finding:1', 'typed:1'].map(id => pick(evidence, id).context), [[0, 1], [0, 1], [0, 1], [2], [2]]);
  const figure = claimHtml(evidence, 'c1'), main = claimHtml(evidence, 'summary'), side = claimHtml(evidence, 'side_finding:1');
  for (const html of [figure, main]) {
    assert.match(html, /Investigation context[\s\S]*without saying which statement each one supports/);
    assert.match(html, new RegExp(`${PAY}<br>Record located\\. Cited for the whole investigation`));
    assert.match(html, new RegExp(`Missing evidence: 1 of 2 citations have no record to show \\(${PAY2}\\)`));
  }
  // The records open under an explanation. Under a figure they stay a list, so none looks like its source.
  assert.match(main, new RegExp(`<h3>Payment ${PAY}</h3>`));
  assert.doesNotMatch(figure, /class="evidence-record"/);
  assert.match(side, /order:41<br>Record located\. Cited for side finding 1/);
  assert.ok(!side.includes(`${PAY}<br>Record located`) && !side.includes('Missing evidence'));
  assert.match(claimHtml(merchantEvidence(investigation(t, { cite: [] })), 'summary'), /Missing evidence: no record was cited/);
});

test('a record reference is recorded only when a system returned it, whether it was cited or only named in the text', t => {
  const evidence = merchantEvidence(investigation(t, { cite: [PAY, PAY2, RAZORPAY_ORDER], summary: 'See order:41, order:99, #7 and xpay_' + 'a'.repeat(14) + '.',
    cause_note: 'Order:41 failed.', calls: [CALLS[1], { tool: 'wc_list_orders', args: {}, result: [order()], at: NOW }] }));
  assert.deepEqual(labels(evidence, 'record'), { [`record:${PAY}`]: 'recorded', [`record:${PAY2}`]: 'unknown', [`record:${RAZORPAY_ORDER}`]: 'recorded',
    'record:order:41': 'recorded', 'record:order:99': 'unknown' });
  const named = pick(evidence, 'record:order:41');
  assert.deepEqual([named.cited, named.within, named.records], [false, ['summary', 'cause_note'], ['order:41']]);
  assert.deepEqual(labels(evidence, 'figure'), {}); // The digits of an ID are no figure.
  assert.match(evidenceHtml(evidence), /<h2>Named in the text, not cited<\/h2><article class="evidence-record"><h3>Order order:41/);
  assert.match(claimHtml(evidence, 'record:order:41'), /Appears in: Main explanation, Note on the cause[\s\S]*not cited as evidence[\s\S]*<h3>Order order:41/);
  assert.doesNotMatch(claimHtml(evidence, 'record:order:99'), /Cited record/);
  assert.match(claimHtml(evidence, 'record:order:99'), /<strong>Unknown<\/strong>[\s\S]*could not be located/);
  assert.doesNotMatch(claimHtml(evidence, `record:${PAY}`), /not cited as evidence|Investigation context/);
  const empty = { tool: 'fetch_order_payments', args: { order_id: RAZORPAY_ORDER }, result: { items: [] }, at: NOW };
  const looked = merchantEvidence(investigation(t, { calls: [empty], cite: [RAZORPAY_ORDER] }));
  assert.equal(pick(looked, `record:${RAZORPAY_ORDER}`).label, 'recorded');
  assert.match(claimHtml(looked, `record:${RAZORPAY_ORDER}`), /this order has no payments/);
});

test('a phone number the text splits is never offered as figures, and one the mask misses withholds everything', t => {
  const run = summary => merchantEvidence(investigation(t, { summary, side: [{ summary: 'Call 98765 01234 about 12 orders', evidence_ids: [] }] }));
  const evidence = run('Mail 98765.43210@example.org or 98765 43210, then 9876543210: 30% fell.');
  assert.deepEqual(evidence.claims.filter(c => c.kind === 'figure').map(c => c.text), ['30%', '12']);
  assert.doesNotMatch(JSON.stringify(evidence), /98765|43210/);
  assert.deepEqual(run('Call 98765-0-1234 now'), { status: 'withheld' }); // The run's own customer, in an odd grouping.
});

test('no claim quotes the explanation, holds a private value, offers a control or vouches', t => {
  const source = investigation(t, { calls, claims: [claim('c1')], summary: 'Peregrine told Zenobia Quillfeather that {c1}.', cause_note: 'Ask ops-marlow',
    side: [{ summary: 'Ring my neighbour', evidence_ids: [PAY] }] });
  const log = readFileSync(source.path, 'utf8'), evidence = merchantEvidence(source);
  assert.equal(evidence.status, 'ready');
  const pages = evidence.claims.map(c => claimHtml(evidence, c.id));
  for (const secret of PRIVATE) {
    assert.ok(log.includes(secret), secret);
    for (const out of [JSON.stringify(evidence), ...pages]) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), secret);
  }
  for (const html of pages) assert.doesNotMatch(html, /<a |<button|<form|\bverified claim|\bproven\b/i);
  assert.match(claimHtml(evidence, 'record:nobody'), /not part of this investigation/);
  assert.equal(claimHtml({ status: 'withheld' }, 'summary'), '<p>Evidence withheld</p>');
  const forged = { ...evidence, claims: [{ ...pick(evidence, 'c1'), text: '<b>&' }] };
  assert.match(claimHtml(forged, 'c1'), /<h2>&lt;b&gt;&amp;<\/h2>/);
});
