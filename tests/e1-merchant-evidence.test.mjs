import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { evidenceHtml, rupees } from '../e1/merchant-evidence-html.mjs';
import { merchantEvidence } from '../e1/merchant-evidence.mjs';
import { rupees as written } from '../e1/render.mjs';
import { CALLS, EVENT, investigation, linkNote, MESSAGE, order, PAY, PAY2, payment, PRIVATE, RAZORPAY_ORDER, REFUND } from './fixtures/e1-evidence.mjs';

const byId = (evidence, id) => evidence.records.find(r => r.id === id);
const states = evidence => evidence.citations.map(c => [c.ref, c.state]);
const NOW = '2026-12-04 14:00:00';

test('an amount in the evidence is written as the agent’s own figures are', () => {
  for (const paise of [0, 1, 10, 99, 100, 129900, 2724747, 9999999, 10000000, 44807253, 123456789012]) assert.equal(rupees(paise), written(paise));
  for (let paise = 7; paise < 5_000_000_000; paise = paise * 3 + 1) assert.equal(rupees(paise), written(paise));
});

test('each citation connects to its record, with every observation, its time and the records it belongs with', t => {
  const evidence = merchantEvidence(investigation(t));
  assert.equal(evidence.status, 'ready');
  assert.deepEqual(evidence.citations[0], { ref: PAY, side_finding: null, state: 'found', records: [PAY], named_by: [] });
  assert.ok(evidence.citations.every(c => c.state === 'found'));
  const paid = byId(evidence, PAY);
  assert.deepEqual([paid.kind, paid.source, paid.order, paid.uncertain], ['payment', 'Razorpay', 'order:41', false]);
  assert.deepEqual(paid.observations.map(o => [o.at, o.fields.status, o.fields.captured]),
    [['2026-12-04 13:30:00', 'authorized', false], [NOW, 'captured', true]]);
  assert.deepEqual(paid.observations[1].fields, { status: 'captured', amount_paise: 129900, currency: 'INR', captured: true,
    refunded_paise: 0, method: 'upi', razorpay_order: RAZORPAY_ORDER, created_at: '2026-12-04 13:15:00' });
  // The uncited message joins through the order number the customer typed.
  assert.deepEqual(paid.related, [{ id: 'order:41', uncertain: false }, { id: MESSAGE, uncertain: false }]);
  assert.deepEqual(byId(evidence, 'order:41').observations[0].fields, { status: 'pending', amount_paise: 129900, currency: 'INR',
    payment_method: 'razorpay', payment: null, created_at: '2026-12-04 13:14:00', paid_at: null });
  assert.equal(byId(evidence, 'deploy:7').observations[0].fields.created_at, '2026-12-04 10:00:00');
});

test('the complete prepared data and its display hold no private value, reasoning, grade, decision or run identity', t => {
  const source = investigation(t), log = readFileSync(source.path, 'utf8');
  const evidence = merchantEvidence(source), data = JSON.stringify(evidence), html = evidenceHtml(evidence);
  for (const secret of PRIVATE) {
    assert.ok(log.includes(secret), secret); // The probe is real: the log holds each value.
    for (const out of [data, html]) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), secret);
  }
  assert.ok(!data.includes(source.head));
  // Nothing else in the run names Peregrine, so only leaving prose out hides them. What is hidden is named.
  assert.deepEqual(byId(evidence, 'deploy:8').observations[0].withheld, ['creator', 'description']);
  assert.equal(byId(evidence, 'deploy:7').observations[0].fields.change, 'Update woo-razorpay from 4.8.7 to 4.8.8');
  assert.deepEqual(byId(evidence, 'order:41').observations[0].withheld, ['billing', 'notes']);
  assert.match(html, /Not shown: email, phone, message text/);
});

test('a cited record no lookup returned is missing, and one a broken lookup could have held is unavailable', t => {
  const args = { payment_id: PAY2 }, cite = [PAY2, 'order:99', EVENT];
  const state = calls => Object.fromEntries(states(merchantEvidence(investigation(t, { calls, cite }))));
  assert.deepEqual(state([]), { [PAY2]: 'missing', 'order:99': 'missing', [EVENT]: 'missing' });
  const none = { error: { code: 'BAD_REQUEST_ERROR' }, note: `No payment ${PAY2} exists as of now (${NOW} IST). Copy the id.` };
  assert.equal(state([{ tool: 'fetch_payment', args, envelope: none }])[PAY2], 'missing');
  assert.equal(state([{ tool: 'fetch_payment', args, envelope: { error: { code: 'SERVER_ERROR' }, note: 'n' } }])[PAY2], 'unavailable');
  assert.equal(state([{ tool: 'fetch_payment', args, outcome: false }])[PAY2], 'unavailable');
  // Another payment's failed lookup says nothing about this one. A list that broke might have held any of its kind.
  assert.equal(state([{ tool: 'fetch_payment', args: { payment_id: PAY }, outcome: false }])[PAY2], 'missing');
  assert.deepEqual(state([{ tool: 'webhook_deliveries', args: {}, envelope: { result: { items: 'broken' } } }]),
    { [PAY2]: 'missing', 'order:99': 'missing', [EVENT]: 'unavailable' });
  assert.equal(state([{ tool: 'webhook_deliveries', args: {}, ran: false, envelope: { error: { code: 'CAP' } } }])[EVENT], 'missing');
});

test('conflicting identifiers never choose an order or join two payments', t => {
  const evidence = merchantEvidence(investigation(t, { cite: [PAY, REFUND], calls: [
    { tool: 'wc_list_orders', args: {}, result: [order({ transaction_id: PAY }), order({ id: 42, transaction_id: PAY })], at: NOW },
    { tool: 'fetch_payment', args: { payment_id: PAY }, result: payment(), at: NOW },
    { tool: 'fetch_all_refunds', args: {}, at: NOW, result: { items: [{ id: REFUND, payment_id: PAY }, { id: REFUND, payment_id: PAY2 }] } },
  ] }));
  const paid = byId(evidence, PAY), back = byId(evidence, REFUND);
  assert.deepEqual([paid.order, paid.uncertain, back.order, back.uncertain], [null, true, null, true]);
  assert.deepEqual(paid.related, [REFUND, 'order:41', 'order:42'].map(id => ({ id, uncertain: true })));
  assert.match(evidenceHtml(evidence), /order:42 · Relationship uncertain/);
  // Unlinked is not uncertain: nothing conflicts here.
  const alone = byId(merchantEvidence(investigation(t, { cite: [PAY], calls: CALLS.slice(0, 2) })), PAY);
  assert.deepEqual([alone.order, alone.uncertain, alone.related], [null, false, []]);
});

test('an order looked up without payments is an answer, and an unreturned ID still leads to the record naming it', t => {
  const empty = { tool: 'fetch_order_payments', args: { order_id: RAZORPAY_ORDER }, result: { items: [] }, at: NOW };
  const [looked] = merchantEvidence(investigation(t, { calls: [empty], cite: [RAZORPAY_ORDER] })).citations;
  assert.deepEqual([looked.state, looked.records], ['no_payments', []]);
  const evidence = merchantEvidence(investigation(t, { calls: [CALLS[2]], cite: [RAZORPAY_ORDER] }));
  assert.deepEqual([evidence.citations[0].state, evidence.citations[0].named_by], ['missing', ['order:41']]);
  assert.deepEqual(evidence.records.map(r => r.id), ['order:41']);
  assert.match(evidenceHtml(evidence), /could not be located · named by order:41/);
});

test('a value that cannot be read says so and never becomes zero, and a Razorpay order leads to its payments', t => {
  const evidence = merchantEvidence(investigation(t, { cite: ['order:41'], side: [[RAZORPAY_ORDER]], calls: [
    { tool: 'fetch_order_payments', args: { order_id: RAZORPAY_ORDER }, result: { items: [payment({ amount: 'lots' }),
      payment({ id: PAY2, status: 'failed', currency: 'USD', created_at: undefined })] } },
    { tool: 'wc_get_order', args: { order_id: 41 }, result: { order: order(), notes: [linkNote] }, at: NOW }] }));
  assert.deepEqual(evidence.citations[1], { ref: RAZORPAY_ORDER, side_finding: 0, state: 'found', records: [PAY, PAY2], named_by: [] });
  const [seen] = byId(evidence, PAY).observations;
  assert.deepEqual([seen.at, seen.unreadable, 'amount_paise' in seen.fields], [null, ['amount_paise'], false]);
  // Wrong units, an unnamed currency and an empty list of notes are each reported as what they are.
  const odd = merchantEvidence(investigation(t, { cite: [PAY, 'order:41'], calls: [
    { tool: 'fetch_payment', args: { payment_id: PAY }, result: payment({ created_at: 1796370300000000, currency: 'US$' }), at: NOW },
    { tool: 'wc_get_order', args: { order_id: 41 }, result: { order: order(), notes: [] }, at: NOW }] }));
  assert.deepEqual(byId(odd, PAY).observations[0].unreadable, ['currency', 'created_at']);
  assert.match(evidenceHtml(odd), /<dd>1299.00, currency not recorded<\/dd>/);
  assert.deepEqual(byId(odd, 'order:41').observations[0].withheld, ['billing']);
  const html = evidenceHtml(evidence);
  assert.match(html, /Observation time unavailable[\s\S]*Could not be read: amount/);
  assert.match(html, /<dt>Amount<\/dt><dd>1299.00 USD<\/dd>/);
  assert.match(html, /side finding 1/);
});

test('changed input withholds everything, a run with no proposal says so, and the display escapes and never vouches', t => {
  const source = investigation(t), html = evidenceHtml(merchantEvidence(source));
  assert.match(html, /That does not verify its explanation/);
  assert.doesNotMatch(html, /<a |<button|<form/);
  assert.deepEqual(merchantEvidence({ ...source, head: '0'.repeat(64) }), { status: 'withheld' });
  writeFileSync(source.path, readFileSync(source.path, 'utf8').replace('129900', '129901'));
  assert.deepEqual(merchantEvidence(source), { status: 'withheld' });
  assert.equal(evidenceHtml({ status: 'withheld' }), '<p>Evidence withheld</p>');
  assert.deepEqual(merchantEvidence(investigation(t, { cite: ['pay_short'] })), { status: 'withheld' });
  assert.deepEqual(merchantEvidence(investigation(t, { propose: false })), { status: 'no_proposal' });
  // A phone number that reaches a shown field, in a form the mask misses, stops the whole view.
  const deploy = { ...CALLS[4], result: [{ id: 7, description: 'Update p-98765-0-1234 from 1.0 to 1.1' }] };
  assert.deepEqual(merchantEvidence(investigation(t, { calls: [CALLS[3], deploy], cite: ['deploy:7'] })), { status: 'withheld' });
  const [citation] = merchantEvidence(investigation(t)).citations;
  assert.match(evidenceHtml({ status: 'ready', records: [], citations: [{ ...citation, ref: '<b>&' }] }), /&lt;b&gt;&amp;/);
});
