import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../e1/canonical.mjs';
import { decisionCard } from '../e1/discovery-card.mjs';
import { discoveryHtml } from '../e1/discovery-html.mjs';
import { discoveryQueue } from '../e1/discovery.mjs';
import { inr, ist } from '../e1/notices.mjs';
import { sha256, verifyChain, ZERO } from '../e1/run-log.mjs';
import { judgeShortening, shortenMessage } from '../e1/shorten.mjs';
import { cardOf } from '../e1/view-card.mjs';
import { escapeHtml } from '../e1/view-html.mjs';
import { main } from '../scripts/e1-discovery.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const original = verifyChain(readFileSync(join(fixtures, 'proposed.jsonl'), 'utf8')).events;
const find = (events, type) => events.find(e => e.type === type);
const file = dir => join(dir, 'proposed.jsonl');
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-card-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(fixtures, dir, { recursive: true });
  return dir;
}
function replace(dir, events) {
  let head = ZERO;
  const lines = events.map((event, seq) => {
    const line = canonicalJson({ ...event, seq, prev: head });
    head = sha256(line);
    return line;
  });
  writeFileSync(file(dir), lines.join('\n') + '\n');
  return { path: file(dir), head, run_id: events[0].run_id };
}
function read(dir) {
  const { queue, sources } = discoveryQueue(dir, 'fixture');
  const source = sources.get(queue.proposals[0]), card = decisionCard(source);
  return { source, card, html: discoveryHtml(queue, 1, card) };
}
async function serve(t, dir) {
  const { server, url } = await main(['fixture', '--from', dir, '--serve']);
  t.after(() => { server.close(); server.closeAllConnections(); });
  return url;
}

test('the page shows the same figures, effects, warnings and citation status as the merchant card', () => {
  const { source, card, html } = read(fixtures);
  const { run_id } = source;
  const priced = Object.fromEntries(Object.entries(find(original, 'priced_proposal')).filter(([k]) => !['seq', 'prev', 'type'].includes(k)));
  const figures = { priced, priced_hash: find(original, 'decision').approval.priced_hash };
  const view = [{ type: 'notice', template: 'proposal_ready', run_id, figures }];
  const live = cardOf({ view, dip: { last: { run_id } }, run: { events: original }, now: priced.now });
  assert.equal(live.broken, null);
  assert.deepEqual(card, {
    alert: find(original, 'send_intent').clock, gap: priced.gap_paise, at: priced.now, expires: live.expiry,
    left: live.left_s, recheck: null, recoverable: live.end_state.recoverable_paise, orders: live.end_state.recoverable_orders.length,
    capture: live.end_state.captured_paise, effects: live.end_state.effects,
    targets: priced.proposal.effects.map(({ type, order_ids, template }) => ({ type, order_ids, template })),
    cause: live.cause,
    agent: { ...live.agent, summary: live.agent.summary.replace('dev-05', '[case]') },
    cited: live.cited.map(({ ref }) => ({ ref })), asks: live.asks,
    flags: live.flags.map(f => f.text), confirmations: live.escalations.map(f => f.text),
  });
  for (const text of [ist(card.alert), inr(card.gap), inr(card.recoverable), inr(card.capture), ist(card.expires),
    ...card.effects, card.cause, card.agent.summary, ...card.flags, ...card.confirmations]) assert.ok(html.includes(escapeHtml(text)));
  for (const r of live.cited) assert.ok(html.includes(`<code>${r.ref}</code></li>`));
  for (const secret of [source.head, source.run_id, figures.priced_hash, priced.proposal_hash, original[0].harness_version])
    assert.ok(!html.includes(secret));
  assert.doesNotMatch(html, /dev-05|fixed_rule|baseline|grade|oracle_answer|watch_window|realised|<script|<form|<button|<input|\/decide/i);
});

test('order detail stays tied to each action and citations show references alone', () => {
  const { card } = read(fixtures);
  const queue = { proposals: [1], incomplete: [], unreadable: [] };
  const html = discoveryHtml(queue, 1, { ...card, orders: 1,
    effects: ['Payments captured on orders #11, #12', 'Customers of orders #12, #13 sent "order confirmed" (simulated, masked)'],
    targets: [{ type: 'capture_payments', order_ids: [11, 12] },
      { type: 'notify', order_ids: [12, 13], template: 'order_confirmed' }],
    cited: [{ ref: 'a', read: true }, { ref: 'b', read: false }],
    asks: [{ order_id: 8, reason: 'Check manually' }] });
  assert.match(html, /<details><summary>Affected orders<small>3<\/small><\/summary>\s*<ul>.*#11, #12.*#12, #13/);
  assert.match(html, /<details><summary>Cited records<\/summary>\s*<ul class="refs"><li class="ref"><code>a<\/code><\/li><li class="ref"><code>b<\/code><\/li><\/ul>/);
  assert.doesNotMatch(html, /unread\b|>Read<|Not read|\d+ read\b/);
  const visible = html.replace(/<details>[\s\S]*?<\/details>/g, '');
  assert.match(visible, /Payments captured on 2 orders.*Customers of 2 orders sent “order confirmed”/);
  assert.match(visible, /1 order<\/small>[\s\S]*#8 · Check manually[\s\S]*Second confirmation/);
  assert.doesNotMatch(visible, /#11|#12|#13|<code>/);
  const wait = discoveryHtml(queue, 1, { ...card, effects: [], targets: [], recheck: card.at, cited: [] });
  assert.match(wait, /No changes proposed[\s\S]*Recheck at[\s\S]*No records cited/);
  assert.doesNotMatch(wait, /Affected orders/);
});

test('later decisions, execution, watch, grades and old notes cannot affect page bytes', t => {
  const dir = folder(t), before = read(dir);
  writeFileSync(join(dir, 'results.json'), '{"grade":"LEAK"}');
  writeFileSync(join(dir, 'notes.json'), '{"annotation":"LEAK"}');
  const events = structuredClone(original);
  for (const e of events.slice(find(events, 'decision').seq)) e.extra = 'LEAK';
  find(events, 'watch_window').revenue_paise = 123;
  find(events, 'stamp').fixed = 'reopened';
  replace(dir, events);
  assert.equal(read(dir).html, before.html);
  const refused = events.slice(0, find(events, 'decision').seq);
  refused.push({ type: 'decision', approved: false, reason: 'LEAK', provenance: 'code' }, ...events.slice(-2));
  replace(dir, refused);
  assert.equal(read(dir).html, before.html);
});

test('agent text is masked and escaped even on a proposal without an approval record', t => {
  const dir = folder(t), events = structuredClone(original);
  const p = find(events, 'proposal'), price = find(events, 'priced_proposal');
  p.arguments.summary = 'test@example.com 9876543210 <script>alert(1)</script>';
  p.arguments.cause_note = 'dev-05-r1-47a98421c401';
  events[p.intent].arguments = JSON.stringify(p.arguments);
  price.proposal = p.arguments;
  price.proposal_hash = sha256(canonicalJson(p.arguments));
  const refused = events.slice(0, price.seq + 1);
  refused.push({ type: 'decision', approved: false, provenance: 'code' }, ...events.slice(-2));
  replace(dir, refused);
  const { html } = read(dir);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /\[case\]/);
  assert.doesNotMatch(html, /test@example|9876543210|dev-05|47a98421c401|<script/);
});

test('only the accepted summary may differ from the proposal call, even after a rejected try', t => {
  const dir = folder(t), events = structuredClone(original);
  const p = find(events, 'proposal'), intent = events[p.intent], outcome = events[p.seq - 1];
  const summary = p.arguments.summary, long = summary + ' Extra detail.'.repeat(100);
  intent.arguments = JSON.stringify({ ...p.arguments, summary: long });
  const attempts = [], sends = [];
  let last = null;
  for (const content of ['Added 999.', '  ' + summary + '  ']) {
    const seq = outcome.seq + attempts.length;
    sends.push(seq);
    attempts.push({ type: 'send_intent', purpose: 'shorten_summary', turn: intent.turn, try: sends.length,
      new_messages: [{ role: 'user', content: shortenMessage(long, { last }) }] },
    { type: 'send_outcome', intent: seq, response: { choices: [{ message: { content } }] } });
    last = judgeShortening(long, content);
  }
  outcome.shortening = { accepted: true, sends, tries: sends.length, original_chars: long.length,
    final_chars: summary.length, dropped: 0 };
  p.summary_shortened = structuredClone(outcome.shortening);
  events.splice(outcome.seq, 0, ...attempts);
  // A refusal has no independent approval hash to invalidate when we rebuild these chains.
  events.splice(events.findIndex(e => e.type === 'decision'), Infinity,
    { type: 'decision', approved: false, provenance: 'code' }, ...events.slice(-2));
  const check = () => decisionCard(replace(dir, events));
  assert.deepEqual(check(), read(fixtures).card);
  const reply = attempts.at(-1).response.choices[0].message;
  reply.content = summary.replace('oracle', 'edited');
  assert.equal(check(), null);
  reply.content = summary;
  p.summary_shortened.sends.reverse();
  assert.equal(check(), null);
  p.summary_shortened.sends.reverse();
  intent.arguments = JSON.stringify({ ...p.arguments, summary: long, cause: 'none' });
  assert.equal(check(), null);
});

test('a fresh valid chain cannot excuse a price, proposal, result or approval mismatch', t => {
  const dir = folder(t);
  for (const change of [
    e => { find(e, 'priced_proposal').captured_paise++; },
    e => { find(e, 'priced_proposal').expiry = Number.MAX_SAFE_INTEGER; },
    e => { find(e, 'proposal').arguments.summary = 'LEAK'; },
    e => { find(e, 'proposal').result.result.recoverable.inr++; },
    e => { find(e, 'decision').approval.log_head = ZERO; },
    e => { find(e, 'decision').approval.priced_hash = ZERO; },
    e => { find(e, 'decision').approval.run_id = 'LEAK'; },
    e => { find(e, 'call_outcome').result_sha256 = ZERO; },
  ]) {
    const events = structuredClone(original);
    change(events);
    const source = replace(dir, events);
    assert.equal(decisionCard(source), null);
  }
});

test('the loopback server only serves the current page and rechecks its pinned head on every visit', async t => {
  const dir = folder(t), url = await serve(t, dir);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(await response.text(), read(dir).html);
  for (const path of ['/0', '/2', '/1?grade', '/batch.json', '/proposed.jsonl', '/decide'])
    assert.equal((await fetch(url + path)).status, 404);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  assert.equal((await fetch(url, { headers: { Origin: 'https://example.org' } })).status, 403);
  const events = structuredClone(original);
  events.at(-1).extra = 'LEAK';
  replace(dir, events);
  assert.ok(read(dir).card);
  for (const broken of [false, true]) {
    if (broken) writeFileSync(file(dir), 'LEAK');
    const r = await fetch(url + '/1'), body = await r.text();
    assert.equal(r.status, 409);
    assert.match(body, /Proposal unavailable/);
    assert.doesNotMatch(body, /LEAK|Proposed fix|Cited records/);
  }
});

test('a missing price is reported even when no decisions remain', async t => {
  const dir = folder(t);
  replace(dir, original.filter(e => e.type !== 'priced_proposal'));
  const url = await serve(t, dir), html = await (await fetch(url)).text();
  assert.match(html, /No proposals to review/);
  assert.match(html, /Incomplete or unreadable runs · 1/);
  assert.doesNotMatch(html, /Proposed fix|Cited records/);
  assert.throws(() => main(['fixture', '--serve', '--json', '--from', dir]), /usage/);
});
