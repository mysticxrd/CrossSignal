// Ticket 45D: code calculates and writes each figure from a resolved claim; anything it could not resolve, and any
// figure the model typed itself, is never written as checked. Offline.
import assert from 'node:assert/strict';
import test from 'node:test';
import { unsupportedFigures, writtenOf } from '../e1/figures.mjs';
import { loadControlsV2 } from '../e1/judge-controls/load.mjs';
import { AGENT_PROMPT } from '../e1/prompt.mjs';
import { perturb } from '../scripts/e1-figures.mjs';
import { RENDER_VERSION, UNCERTAIN, UNCHECKED, phraseOf, renderProposal, rupees } from '../e1/render.mjs';
import { judgeShortening } from '../e1/shorten.mjs';
import { PROPOSE_V4, resolveProposalClaims } from '../e1/toolset-v4.mjs';

// The worked case of tests/e1-claims.test.mjs, in the shape propose takes: dev control h03's compare_records report.
const h03 = loadControlsV2({ split: 'dev' }).find(c => c.id === 'v2-dev-h03').input.results;
const COMPARE = { tool: 'compare_records', from: 1796286600, to: 1796373000 };
const CAPTURED = [{ key: 'woocommerce_status', value: 'processing' }, { key: 'razorpay_status', value: 'captured' }];
const claim = (id, over = {}) => ({ id, measure: 'inr', unit: 'rupees', source: COMPARE, filters: CAPTURED, period: 'window',
  operation: 'change', whole: null, precision: 1, ...over });
const render = (summary, claims, more = {}) => renderProposal({ summary, cause_note: null, side_findings: [], claims, ...more },
  resolveProposalClaims(claims, h03));

test('45D: the worked case is written as a fall of 44.4% in captured revenue against the same hours a week earlier', () => {
  const { proposal, rendering } = render('Since the 14:00 deploy, {c1}.', [claim('c1')]);
  assert.equal(proposal.summary, 'Since the 14:00 deploy, revenue (store status processing, Razorpay status captured) fell 44.4% '
    + 'between 2026-12-03 14:00 and 2026-12-04 14:00 IST, to ₹2,63,211.74 from ₹4,73,479.25 in the same hours a week earlier.');
  // Stored for replay: the version, the model's text, and the phrase; the source values and formula are the claim's.
  assert.equal(rendering.version, RENDER_VERSION);
  assert.equal(rendering.texts.summary, 'Since the 14:00 deploy, {c1}.');
  assert.deepEqual(rendering.phrases, [{ id: 'c1', text: proposal.summary.slice(24, -1) }]);
  assert.deepEqual([rendering.unknown, rendering.unused, rendering.unbacked], [[], [], []]);
});

test('45D: a value, a count and a share are written whole, each with its period; a phrase opening a sentence is capitalised', () => {
  const failed = [{ key: 'woocommerce_status', value: 'failed' }, { key: 'razorpay_status', value: 'authorized' }];
  const { proposal } = render('{c1}. {c2}; {c3}', [claim('c1', { filters: failed, operation: 'value', precision: 0 }),
    claim('c2', { measure: 'count', unit: 'orders', filters: failed, operation: 'value', precision: 0 }),
    claim('c3', { operation: 'share', whole: CAPTURED.slice(0, 1) })]);
  const window = 'between 2026-12-03 14:00 and 2026-12-04 14:00 IST';
  assert.equal(proposal.summary, [`Order value (store status failed, Razorpay status authorized) came to ₹1,35,331 ${window}.`,
    `Orders (store status failed, Razorpay status authorized) came to 17 ${window};`,
    `revenue (store status processing, Razorpay status captured) was 75.7% of order value (store status processing) ${window}`].join(' '));
});

test('45D: direction comes from the records, and rounding is explicit, half up on integers', () => {
  const base = { ok: true, measure: 'inr', unit: 'rupees', bounds: { from: '2026-12-03 14:00:00', to: '2026-12-04 14:00:00' }, precision: 1 };
  const change = (current, baseline) => phraseOf({ ...base, operation: 'change', current, baseline }, { filters: [] });
  assert.match(change(150, 100), /^order value rose 50\.0% between 2026-12-03 14:00 and 2026-12-04 14:00 IST, to ₹1\.50 from ₹1\.00 /);
  assert.match(change(99960, 100000), /^order value fell less than 0\.1% between .* IST, to ₹999\.60 from ₹1,000\.00 /);
  // 1.005% is a tie at two decimals: half up gives 1.01, where (1.005).toFixed(2) gives 1.00.
  const share = phraseOf({ ...base, operation: 'share', current: 1005, whole: 100000, precision: 2, bounds: { from: 'a', to: 'b' } },
    { filters: [], whole: [] });
  assert.match(share, /was 1\.01% of order value/);
  assert.deepEqual([rupees(26321174), rupees(26321174, 0), rupees(26321150, 0), rupees(5, 1), rupees(7)], ['₹2,63,211.74', '₹2,63,212', '₹2,63,212', '₹0.1', '₹0.07']);
});

test('45D: an unresolved claim and a placeholder no claim names are written as uncertain, never as a figure', () => {
  const absent = claim('c2', { filters: [{ key: 'razorpay_status', value: 'refunded' }] });
  const { proposal, rendering } = render('{c1}, while {c2} and {c7}.', [claim('c1'), absent], {
    cause_note: 'See {c2}.', side_findings: [{ summary: '{c7} webhooks failed.', evidence_ids: [] }] });
  assert.match(proposal.summary, new RegExp(`^Revenue .* fell 44\\.4%.*, while ${UNCERTAIN} and ${UNCERTAIN}\\.$`));
  assert.equal(proposal.cause_note, `See ${UNCERTAIN}.`);
  assert.equal(proposal.side_findings[0].summary, `${UNCERTAIN[0].toUpperCase()}${UNCERTAIN.slice(1)} webhooks failed.`);
  assert.deepEqual(rendering.phrases.map(p => p.id), ['c1', 'c2']);
  assert.equal(rendering.phrases[1].text, UNCERTAIN);
  assert.deepEqual([rendering.unknown, rendering.unused], [['c7'], []]);
  // The reason is the resolver's, kept in the claims the loop logs beside the rendering.
  assert.match(resolveProposalClaims([absent], h03)[0].reason, /no row has razorpay_status = refunded/);
});

test('45D: a figure the model typed is marked unchecked and listed, in every text; record references and code\'s figures are not', () => {
  const { proposal, rendering } = render('About 44% fell after deploy:12 at 14:00, {c1}; order:5512 and two orders wait.', [claim('c1'), claim('c3')],
    { cause_note: 'Plugin #670 lost ₹2,000.', side_findings: [{ summary: '3 webhooks failed.', evidence_ids: [] }] });
  assert.match(proposal.summary, new RegExp(`^About 44%${UNCHECKED.replace(/[()]/g, '\\$&')} fell after deploy:12 at 14:00, revenue .* fell 44\\.4% between `));
  assert.match(proposal.summary, /order:5512 and two \(unchecked\) orders wait\.$/);
  assert.equal(proposal.cause_note, 'Plugin #670 lost ₹2,000 (unchecked).');
  assert.equal(proposal.side_findings[0].summary, '3 (unchecked) webhooks failed.');
  assert.deepEqual(rendering.unbacked.map(f => [f.where, f.text]), [['summary', '44%'], ['summary', 'two'], ['cause_note', '₹2,000'], ['side_findings[0]', '3']]);
  assert.deepEqual(rendering.unused, ['c3']);
});

test('45D: a number the shortener adds is caught twice: the shortening is refused, and the summary scan marks it', () => {
  const original = `{c1}, since the deploy. ${'Detail. '.repeat(10)}`;
  // A placeholder is one token: its digit does not let a reply write "1".
  assert.deepEqual(judgeShortening(original, '{c1}, since the deploy.').added, []);
  assert.deepEqual(judgeShortening(original, 'Revenue fell 1%, since the deploy.').added, ['1']);
  assert.equal(judgeShortening(original, 'Revenue fell 1%, since the deploy.').accepted, false);
  // A number the original held is no addition to the shortener, but it is one the model typed: the scan marks it.
  const typed = render('Down 44% since the deploy, {c1}.', [claim('c1')]);
  assert.deepEqual(typed.rendering.unbacked.map(f => f.text), ['44%']);
});

test('45D review: the mark sits on a figure, not after the comma that ends its clause', () => {
  const { proposal, rendering } = render('We lost ₹2,000, then 12, 13 more.', []);
  assert.equal(proposal.summary, 'We lost ₹2,000 (unchecked), then 12 (unchecked), 13 (unchecked) more.');
  assert.deepEqual(rendering.unbacked.map(f => f.text), ['₹2,000', '12', '13']);
});

test('45D review: a malformed claim before a good one with its id never hides the good one\'s figure', () => {
  const count = over => claim('c1', { measure: 'count', unit: 'orders', operation: 'value', ...over });
  const claims = [count({ precision: 1 }), count({ precision: 0 })];
  assert.deepEqual(resolveProposalClaims(claims, h03).map(r => r.ok), [false, true]);
  assert.match(render('{c1}.', claims).proposal.summary, /^Orders \(store status processing, Razorpay status captured\) came to \d+ between /);
});

test('45D review: the figure check verifies a phrase code wrote by its claim, not by its wording', () => {
  const claims = [claim('c1')], resolved = resolveProposalClaims(claims, h03);
  const { proposal, rendering } = renderProposal({ summary: '{c1}.', cause_note: null, side_findings: [], claims }, resolved);
  const input = { proposal, priced: {}, results: h03 };
  const written = writtenOf([{ type: 'proposal', arguments: proposal, claims: resolved, rendering }]);
  const checked = unsupportedFigures({ ...input, written }).figures;
  assert.ok(checked.length > 0);
  for (const f of checked) assert.deepEqual([f.outcome, f.metric, f.evidence], ['verified', 'claim c1', ['results[2] compare_records']], f.text);
  // The coincidence measure (--perturb) moves only figures the wording trace accepted, never one a claim verified.
  assert.deepEqual(perturb({ ...input, written }), {});
  // Without the claim, the wording alone reads "revenue" as store_revenue's and cannot verify the 44.4%.
  assert.notEqual(unsupportedFigures(input).figures.find(f => f.text === '44.4%').outcome, 'verified');
});

test('45D review: prompt and propose say a placeholder stands for the whole statement, not a bare number', () => {
  assert.match(AGENT_PROMPT, /placeholder, such as \{c1\}, standing for the whole statement: code writes what was measured, over which hours/);
  assert.match(AGENT_PROMPT, /writes the whole statement in place of the placeholder/);
  assert.match(PROPOSE_V4.description, /standing for the whole statement/);
});
