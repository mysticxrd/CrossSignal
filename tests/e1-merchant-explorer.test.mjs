// Evidence explorer, ticket 04: the views a page holds and the ways between them. Fictional and offline. What a reader
// does with them (keyboard, phone, place) needs a browser: tests/e1-explorer-browser.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { claimHtml } from '../e1/merchant-evidence-html.mjs';
import { merchantEvidence } from '../e1/merchant-evidence.mjs';
import { explorerHtml } from '../e1/merchant-explorer.mjs';
import { CALLS, investigation, PAY, PRIVATE, RAZORPAY_ORDER } from './fixtures/e1-evidence.mjs';
import { story } from './fixtures/e1-explorer-host.mjs';

// { claim id: its view }, with the view that answers for any other claim under ''.
const views = html => Object.fromEntries([...html.matchAll(/<template data-investigation="[^"]*"(?: data-claim="([^"]*)")?>([\s\S]*?)<\/template>/g)]
  .map(([, id = '', view]) => [id, view]));
const ways = view => [...view.matchAll(/data-claim="([^"]*)"/g)].map(([, id]) => id);
const one = (evidence, investigationId = 'fictional-1') => explorerHtml([{ investigationId, evidence }]);

test('an explanation leads to its order and on to a payment that was neither cited nor named by its ID', t => {
  const evidence = story(t), all = views(one(evidence));
  assert.ok(ways(all.summary).includes('record:order:41'));
  assert.ok(ways(all['record:order:41']).includes(`record:${PAY}`));
  assert.match(all[`record:${PAY}`], /Not cited, and not named by its full ID in the text\. It is shown because identifiers connect it to a record that was/);
  assert.ok(!evidence.claims.some(c => c.id === `record:${PAY}`));
  // A record the investigation did cite never says so.
  const cited = views(one(merchantEvidence(investigation(t))));
  assert.doesNotMatch(cited[`record:${PAY}`], /not cited/i);
});

test('every way out of a view leads to a view, even when the cited record is missing', t => {
  const calls = [...CALLS, { tool: 'fetch_payment', args: { payment_id: PAY }, envelope: { error: 'x' } }];
  for (const evidence of [story(t), merchantEvidence(investigation(t)), merchantEvidence(investigation(t, { calls, cite: ['order:99', PAY] }))]) {
    const all = views(one(evidence));
    for (const claim of evidence.claims) assert.ok(all[claim.id], claim.id);
    for (const record of evidence.records) assert.ok(all[`record:${record.id}`], record.id);
    for (const [id, view] of Object.entries(all)) for (const way of ways(view)) assert.ok(all[way] && way !== id, `${id} to ${way}`);
  }
  assert.match(views(one(story(t)))['record:order:99'], /Record could not be located/);
  // A record that was not returned still leads to the one that names it, from every view that says so.
  const named = views(one(merchantEvidence(investigation(t, { calls: CALLS.filter(c => c.tool === 'wc_get_order'), cite: [RAZORPAY_ORDER] }))));
  for (const id of ['cause', 'summary', `record:${RAZORPAY_ORDER}`]) assert.ok(ways(named[id]).includes('record:order:41'), id);
});

test('the display alone still has nothing to press', t => {
  const evidence = story(t);
  for (const id of [...evidence.claims.map(c => c.id), `record:${PAY}`]) assert.doesNotMatch(claimHtml(evidence, id), /<(button|a|input|form|script)\b|data-claim/);
});

test('withheld evidence and a run without a proposal answer every claim the same way and hold nothing else', t => {
  for (const [evidence, says] of [[merchantEvidence(investigation(t, { propose: false })), 'This investigation ended without a proposal.'],
    [merchantEvidence({ path: 'no-such-run', run_id: 'x', head: 'x' }), 'Evidence withheld']])
    assert.deepEqual(views(one(evidence)), { '': `<p>${says}</p>` });
  assert.match(views(one(story(t)))[''], /That claim is not part of this investigation/);
});

test('nothing private reaches the page, and an id is never markup', t => {
  const html = one(story(t), '"><script>x</script>');
  for (const secret of PRIVATE) assert.ok(!html.includes(secret), secret);
  assert.doesNotMatch(html, /<script/);
  assert.match(html, /data-investigation="&quot;&gt;&lt;script&gt;/);
});

test('the browser part has no way to send or store anything, and loads nothing else', () => {
  const client = readFileSync(new URL('../e1/merchant-explorer-client.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(client, /\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|cookie|import|history|location|submit)\b/);
});
