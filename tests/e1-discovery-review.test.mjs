import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { canonicalJson } from '../e1/canonical.mjs';
import { sha256, verifyChain, ZERO } from '../e1/run-log.mjs';
import { traceCss, traceExplorer, traceScript } from '../e1/discovery-trace.mjs';
import { saveScript } from '../e1/discovery-review.mjs';
import { main } from '../scripts/e1-discovery.mjs';
import { auditQueue } from './fixtures/e1-audit.mjs';
import { escapeHtml } from '../e1/view-html.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const first = { decision: 'no', impression: 'Keep <this> first.' };
const trace = { ...first, observation: 'I checked the calls.', problem: 'Cannot verify', impact: 'I would wait.' };
const fields = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
const hidden = /Action grade|Simulated decision|48-hour watch|fixed_rule|verification_mismatch|watch_window|reasoning_content|dev-05|\/compare\//;
const events = file => verifyChain(readFileSync(file, 'utf8')).events;
function rewrite(file, rows) {
  let prev = ZERO;
  const lines = rows.map((e, seq) => {
    const line = canonicalJson({ ...e, seq, prev });
    prev = sha256(line);
    return line;
  });
  writeFileSync(file, lines.join('\n') + '\n');
  return prev;
}

async function reader(t, commitment, batch = 'fixture') {
  const dir = mkdtempSync(join(tmpdir(), 'discovery-')), folder = join(dir, 'batch'), commitmentsDir = join(dir, 'commitments');
  const audit = batch === 'fictional-audit' ? auditQueue(folder) : null;
  if (!audit) cpSync(fixtures, folder, { recursive: true });
  const file = join(folder, 'proposed.jsonl'), other = join(folder, 'no-action.jsonl');
  if (commitment) {
    mkdirSync(commitmentsDir);
    const body = commitment({ file, other });
    writeFileSync(join(commitmentsDir, 'fixture.json'), typeof body === 'string' ? body : JSON.stringify(body));
  }
  let as = [];
  const open = () => main([batch, '--review', '--from', folder, ...as], { notesDir: dir, commitmentsDir });
  let app = await open();
  const close = () => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); });
  t.after(async () => { await close(); rmSync(dir, { recursive: true, force: true }); });
  // Its own socket for each request: a save blocks the server past its 5 s keep-alive (see e1-discovery.test.mjs).
  const ownSocket = { Connection: 'close' };
  const get = path => fetch(app.url + path, { headers: ownSocket });
  const page = async path => (await get(path)).text();
  const post = (path, data, origin = app.url) => fetch(app.url + path,
    { method: 'POST', headers: { ...ownSocket, Origin: origin }, body: new URLSearchParams(data) });
  const save = async (path, data) => post(path, { ...fields(await page(path)), ...data });
  return { dir, folder, commitmentsDir, file, other, db: join(dir, batch + '.sqlite'), page, get, post, save, audit,
    restart: async (reviewer = as[1]) => { await close(); as = reviewer ? ['--reviewer', reviewer] : []; app = await open(); } };
}

function checkAuditTrace(html, run) {
  const { n, email, result, payment, first, second } = run;
  assert.ok(html.includes(`wc_list_orders<small>Successful call · event 4 · ${n} ms · ${Buffer.byteLength(result)} bytes (UTF-8) · 1 record returned`));
  assert.ok(html.includes('Requested elapsed · 1 h'));
  assert.ok(html.includes('result[0].date_created</th><td>2026-12-04T13:15:00</td><td>2026-12-04 13:15:00</td><td>2026-12-04 07:45:00</td>'));
  const masked = text => text.replaceAll(email, 'r•••••@example.org');
  const copies = [...html.matchAll(/Full request JSON · display copy<\/summary><pre tabindex="0">([^<]*)<\/pre>/g)]
    .map(m => m[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
  assert.equal(copies.length, 2);
  for (const [i, body] of [first, second].entries()) {
    assert.ok(copies[i] === masked(JSON.stringify(body)), 'complete masked request ' + (i + 1));
    assert.ok(html.includes('in request order · SHA-256 ' + sha256(JSON.stringify(body.tools))));
  }
  assert.ok(html.includes('<dt>Removed</dt><dd>' + first.tools.slice(0, -1).map(t => t.function.name).join(', ') + '</dd>'));
  assert.ok(html.includes('Tool choice · Changed since previous request'));
  assert.ok(html.includes('Full tool result · display copy</summary><pre tabindex="0">' + escapeHtml(masked(result)) + '</pre>'));
  assert.ok(html.includes('Reasoning text was recorded and is excluded by review policy.'));
  assert.ok(html.includes('Reasoning tokens</dt><dd>10</dd>'));
  assert.ok(!html.includes(sha256('PRIVATE-SCRATCH-' + n)));
  assert.ok(html.includes('data-pin="' + run.head + ':4"'));
  if (n === 48) return;
  const order = html.split('id="order-12136"')[1].split('class="step"')[0];
  assert.ok(order.includes('href="#a1-e4">wc_list_orders · call 4 · result 5'));
  assert.ok(order.includes('Returned · row 1 · order:12136 · mentions ' + payment));
  assert.ok(order.includes('Included in verified requests · <a href="#a1-e6">event 6'));
  assert.ok(order.includes('href="#a1-e11">Proposal · cited ' + payment));
  assert.ok(order.includes('No matching return established in this attempt.'));
}

test('fictional 48-investigation audit keeps comparison closed until every independent review is saved', async t => {
  const r = await reader(t, null, 'fictional-audit');
  const seen = new Set();
  const page = async (path, status = 200) => {
    const response = await r.get(path), html = await response.text();
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'.*script-src 'self'; connect-src 'self'$/);
    assert.doesNotMatch(html, /PRIVATE-SCRATCH|stub reasoning|reasoning_content|reader\d+@example|<img\b|<iframe\b|(?:src|href|action)="(?:https?:)?\/\//i);
    if (status !== 200 || !path.startsWith('/compare/')) {
      assert.doesNotMatch(html, /Action grade|Simulated decision|Automatically approved|<h2>Execution|48-hour watch|fixed_rule|watch_window|oracle_answer|op_intent|verification_mismatch|dev-\d+/);
    }
    return html;
  };
  const unopened = /Browse by order|wc_list_orders|PRIVATE-SCRATCH|Full request JSON|trace\.js|class="explorer"|Not read\b|\bunread\b|\d+ read\b/;
  for (const path of ['/1/trace', '/1?order=12136', '/1%23order-12136', '/batch.json', '/49']) await page(path, 404);
  for (const path of ['/save.js', '/trace.js']) assert.doesNotMatch(await page(path), /pay_A+|send_outcome|sendBeacon|https?:\/\//);
  const initial = await page('/1#order-12136');
  assert.doesNotMatch(initial, unopened);
  const mark = new URLSearchParams(/data-defer="([^"]+)"/.exec(initial)[1].replaceAll('&amp;', '&'));
  assert.equal((await r.post('/1/defer', mark)).status, 200);
  await r.restart();
  assert.equal(new URL((await r.get('/')).url).pathname, '/2');
  assert.doesNotMatch(await page('/1'), unopened);
  for (const n of [...Array.from({ length: 47 }, (_, i) => i + 2), 1]) {
    const path = '/' + n;
    await page('/compare/' + n, 403);
    let html = await page(path);
    assert.ok(html.includes('Run ' + n + ' of 48'));
    assert.ok(!html.includes('Compare outcomes'));
    if (n === 1) assert.ok(html.includes('47 of 48 complete') && html.includes('1 deferred'));
    const proposal = n === 48 ? null : html;
    if (proposal) {
      assert.doesNotMatch(html, unopened);
      const data = { ...fields(html), ...first };
      if (n === 1) assert.equal((await r.post(path, { ...data, impression: '' })).status, 409);
      assert.equal((await r.post(path, data)).status, 200);
      if (n === 1) {
        await r.restart();
        assert.equal((await r.post(path, data)).status, 200);
        await page('/compare/2', 403);
      }
      html = await page(path);
      assert.equal(fields(html).revision, '1');
    } else assert.ok(html.includes('No proposal to decide') && !html.includes('name="decision"'));
    const run = r.audit.find(item => html.includes('data-pin="' + item.head + ':4"'));
    assert.ok(run && !seen.has(run.head));
    if (proposal) {
      assert.ok(proposal.includes('Fictional review ' + run.n + '</p>'));
      assert.ok(proposal.includes('<code>' + run.payment + '</code>'));
      assert.ok(!proposal.includes(run.head));
    } else assert.equal(run.n, 48);
    assert.deepEqual([...new Set(html.match(/pay_A+\d+/g))], [run.payment]);
    seen.add(run.head);
    checkAuditTrace(html, run);
    const save = { ...fields(html), ...(n === 48 ? {} : first), observation: 'Read the returned row', pin: run.head + ':4' };
    if (n === 1) {
      assert.equal((await r.post(path, { ...save, pin: ZERO + ':4' })).status, 409);
      await page('/compare/1', 403);
    }
    assert.equal((await r.post(path, save)).status, 200);
    if (n === 1) {
      assert.equal((await r.post(path, save)).status, 200);
      const saved = await page(path);
      assert.equal(fields(saved).revision, '2');
      assert.equal((await r.post(path, { ...save, ...fields(saved), decision: 'yes', impression: 'Revised assessment' })).status, 200);
    }
  }
  assert.equal(seen.size, 48);
  await r.restart();
  const final = await page('/1#order-12136');
  assert.equal(fields(final).revision, '3');
  assert.match(final, /48 of 48 complete[\s\S]*Compare outcomes/);
  assert.match(final, /First impression[\s\S]*Keep &lt;this&gt; first[\s\S]*Revised assessment/);
  assert.match(final, /id="a1-e4" tabindex="-1"><p class="pinned-by">[\s\S]*href="#note-1"[\s\S]*href="#note-2"/);
  const compared = await page('/compare/1');
  assert.match(compared, /Your original judgment[\s\S]*Keep &lt;this&gt; first[\s\S]*Later notes and corrections[\s\S]*Revised assessment[\s\S]*Action grade[\s\S]*Simulated decision[\s\S]*Execution[\s\S]*48-hour watch/);
  assert.doesNotMatch(compared, /<form\b|tabindex="[1-9]/);
  for (const { path, head } of r.audit) {
    const chain = verifyChain(readFileSync(path, 'utf8'));
    assert.ok(chain.ok && chain.head === head);
  }
});

test('a first impression opens only this trace, survives correction and restart, and cannot be silently replaced', async t => {
  const r = await reader(t), initial = await r.page('/1'), input = { ...fields(initial), ...first };
  assert.match(initial, /<h1>Revenue fell[\s\S]*Proposed fix[\s\S]*<details class="impression"><summary>Record first impression<span class="draft" data-draft hidden>Unsaved draft<\/span><\/summary><section><form class="notes"[\s\S]*Your first impression[\s\S]*<\/form>[\s\S]*Resume review/);
  assert.match(initial, /Your first impression/);
  assert.doesNotMatch(initial, /Could you safely decide what to do/);
  assert.doesNotMatch(initial, /class="explorer"|name="observation"|name="problem"|First observable|<pre>|store_revenue|call_1_0|trace\.js/);
  assert.doesNotMatch(initial, hidden);
  assert.equal((await r.get('/compare/1')).status, 403);
  assert.equal((await r.post('/1', input, 'https://example.org')).status, 403);
  assert.equal((await r.post('/1', { ...input, impression: ' ' })).status, 409);
  assert.equal((await r.post('/1', { ...input, decision: 'maybe' })).status, 409);
  assert.equal((await r.post('/2', input)).status, 409);
  assert.equal(await (await r.post('/1', input)).text(), '/1#trace');
  await r.restart();
  assert.equal((await r.post('/1', input)).status, 200);
  assert.equal((await r.post('/1', { ...input, decision: 'yes' })).status, 409);
  const after = await r.page('/');
  assert.match(after, /class="explorer"/);
  assert.doesNotMatch(after, /Record first impression/);
  assert.match(after, /Keep &lt;this&gt; first/);
  assert.doesNotMatch(after, hidden);
  assert.equal(fields(after).revision, '1');
  assert.equal((await r.save('/1', first)).status, 409);
  assert.equal(await (await r.save('/1', trace)).text(), '/2');
  assert.equal((await r.save('/1', { ...trace, decision: 'yes', impression: 'A correction' })).status, 200);
  await r.restart();
  const history = await r.page('/1');
  assert.equal(fields(history).revision, '3');
  assert.match(history, /First impression[\s\S]*no[\s\S]*Keep &lt;this&gt; first[\s\S]*A correction/);
  assert.match(history, /I would wait/);
  assert.equal(new URL((await r.get('/')).url).pathname, '/2');
});

test('no-proposal notes carry no decision, and only the complete batch can compare the exact runs', async t => {
  const r = await reader(t), original = readFileSync(r.file);
  await r.save('/1', first);
  await r.save('/1', trace);
  assert.equal((await r.get('/compare/1')).status, 403);
  const other = await r.page('/2');
  assert.match(other, /No proposal to decide/);
  assert.match(other, /class="explorer"/);
  assert.doesNotMatch(other, /name="decision"|name="impression"|Could you safely|<select(?! id="pin")/);
  assert.doesNotMatch(other, hidden);
  assert.equal((await r.save('/2', trace)).status, 409);
  const note = { ...fields(other), observation: 'Run ended here' };
  assert.equal((await r.post('/2', note)).status, 200);
  assert.equal((await r.post('/2', note)).status, 200);
  await r.restart();
  assert.equal(fields(await r.page('/2')).revision, '1');
  assert.match(await r.page('/1'), /Compare outcomes/);
  const compared = await r.page('/compare/1');
  assert.equal(compared.match(/<h1>/g).length, 1);
  assert.match(compared, /<meta name="viewport"[\s\S]*class="explorer"[\s\S]*Your original judgment<\/h2>\s*<p class="note">Saved before the trace opened\.<\/p>[\s\S]*Later notes and corrections \(1\)[\s\S]*<\/aside>[\s\S]*Action grade[\s\S]*Simulated decision[\s\S]*Execution[\s\S]*Landed[\s\S]*48-hour watch[\s\S]*Day 2/);
  assert.doesNotMatch(compared, /<form|name="decision"|tabindex="[1-9]/); // Keyboard order follows the page.
  assert.match(compared, /role="tablist"[\s\S]*<script src="\/trace\.js">/); // Narrow screens get the tabbed panes.
  assert.deepEqual(compared.match(/<button[^>]*>/g).map(b => /^<button type="button" role="tab"/.test(b)), [true, true, true]);
  assert.match(await r.page('/compare/2'), /First observation[\s\S]*No decision[\s\S]*No execution recorded[\s\S]*No watch recorded/);
  assert.deepEqual(readFileSync(r.file), original);
  const changed = events(r.other);
  changed.splice(-2, 0, { type: 'call_intent', tool: 'store_revenue', clock: 0, arguments: '{}' },
    { type: 'call_outcome', intent: changed.length - 2, ran: false, shown: false });
  rewrite(r.other, changed);
  assert.equal((await r.get('/compare/1')).status, 409);
  await r.restart();
  assert.equal((await r.get('/compare/1')).status, 403);
  await r.save('/2', { observation: 'Reviewed the replacement' });
  assert.match(await r.page('/compare/2'), /Excluded from grading[\s\S]*Not scored/);
});

test('a changed head blocks stale writes and cannot inherit an earlier judgment after restart', async t => {
  const r = await reader(t);
  await r.save('/1', first);
  const input = { ...fields(await r.page('/1')), ...trace };
  const changed = events(r.file);
  changed.at(-1).extra = 'new bytes';
  rewrite(r.file, changed);
  assert.equal((await r.post('/1', input)).status, 409);
  assert.equal((await r.get('/1')).status, 409);
  await r.restart();
  const fresh = await r.page('/1');
  assert.equal(fields(fresh).revision, '0');
  assert.doesNotMatch(fresh, /class="explorer"|Keep &lt;this/);
  assert.equal((await r.post('/1', input)).status, 409);
});

test('an interrupted insert rolls back, leaves the trace closed and permits an exact retry', async t => {
  const r = await reader(t), db = new DatabaseSync(r.db);
  const input = { ...fields(await r.page('/1')), ...first };
  try {
    db.exec("CREATE TRIGGER interrupt AFTER INSERT ON notes_v1 BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
    assert.equal((await r.post('/1', input)).status, 409);
    assert.equal(db.prepare('SELECT count(*) AS n FROM notes_v1').get().n, 0);
    assert.doesNotMatch(await r.page('/1'), /class="explorer"/);
    db.exec('DROP TRIGGER interrupt');
  } finally { db.close(); }
  await r.restart();
  assert.equal((await r.post('/1', input)).status, 200);
  assert.match(await r.page('/1'), /class="explorer"/);
});

test('the trace is withheld on the server for every URL until the first impression is saved', async t => {
  const r = await reader(t);
  const payload = /class="explorer"|class="inspector"|Steps in this turn|records? returned|Call times|Requested elapsed|Request SHA-256|store_revenue|propose|call_1_0|1796369400|stub reasoning|<pre\b/;
  for (const path of ['/1', '/1?trace', '/1/trace', '/1/a1-e4', '/trace/1', '/1%23a1-e4', '/1.json']) {
    const response = await r.get(path);
    assert.doesNotMatch(await response.text(), payload, path);
    if (path !== '/1') assert.equal(response.status, 404, path);
  }
  const script = await r.get('/trace.js');
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.doesNotMatch(await script.text(), payload);
  assert.equal((await r.post('/trace.js', {})).status, 404);
  await r.save('/1', first);
  const html = await r.page('/1');
  // Chronological: attempt, then each request with its nested call, then the harness note, in log order.
  assert.match(html, /class="inspector"[\s\S]*<summary>Inputs[\s\S]*<summary>Outputs[\s\S]*<summary>Metadata/);
  assert.match(html, /<nav class="pane timeline"[\s\S]*Attempt 1 · ended with a priced proposal[\s\S]*href="#a1-e1"[\s\S]*Turn 1[\s\S]*href="#a1-e4">store_revenue<small>Ran[\s\S]*href="#a1-e6"[\s\S]*Turn 2[\s\S]*href="#a1-e9">propose[\s\S]*href="#a1-e11">Proposal recorded[\s\S]*<\/nav>/);
  assert.match(html, /<div class="pane detail"[\s\S]*id="a1-e4" tabindex="-1"[\s\S]*Added to history · this harness’s requests cannot be verified[\s\S]*cannot show what the model understood[\s\S]*&quot;from&quot;: 1796369400[\s\S]*<aside class="pane notes"[\s\S]*Keep &lt;this&gt; first[\s\S]*name="observation"/);
  assert.match(html, /role="tablist"[\s\S]*aria-controls="pane-timeline"[\s\S]*aria-controls="pane-detail"[\s\S]*aria-controls="pane-notes"/);
  assert.match(html, /<script src="\/trace.js"><\/script>/);
  // Every timeline link has exactly one step, and nothing past the priced proposal is in the trace.
  const links = [...html.matchAll(/href="#(a\d-e\d+)"/g)].map(m => m[1]);
  for (const id of new Set(links)) assert.equal(html.split(`id="${id}"`).length, 2, id);
  assert.doesNotMatch(html, /stub reasoning|op_intent|tanvi\.reddy|Landed|a1-e1[2-9]\b|a1-e[2-9]\d/);
  assert.doesNotMatch(html, hidden);
});

test('order fragments cannot open the trace until submission, then link both ways without changing the pin', async t => {
  const r = await reader(t);
  const initial = await r.page('/1');
  assert.match(initial, /Cited records<\/summary>[\s\S]*<code>pay_CcEzAZhGP2Fxdu<\/code>/);
  assert.doesNotMatch(initial, /unread\b|>Read<|Not read\b|\d+ read\b|Browse by order|href="#order|id="order-|Order link not established/);
  for (const path of ['/1#orders', '/1#order-12136', '/1#order-context']) assert.equal(await r.page(path), initial);
  for (const path of ['/1/order-12136', '/1?order=12136', '/1%23order-context']) assert.equal((await r.get(path)).status, 404);
  await r.save('/1', first);
  const page = await r.page('/1#order-12136');
  const detail = id => page.split('class="step" id="' + id + '" tabindex="-1">')[1].split('class="step"')[0];
  assert.match(page, /href="#orders">Browse by order/);
  assert.match(detail('orders'), /href="#order-12136">#12136[\s\S]*href="#order-12138">#12138/);
  assert.match(detail('order-12136'), /href="#a1-e9">propose · call 9 · result 10[\s\S]*Requested · order:12136/);
  assert.match(detail('a1-e9'), /Order navigation[\s\S]*href="#order-12136"/);
  assert.match(detail('order-context'), /href="#a1-e4">store_revenue[\s\S]*href="#a1-e11">Proposal · cited pay_CcEzAZhGP2Fxdu[\s\S]*Order link not established/);
  assert.doesNotMatch(detail('order-12136'), /pay_CcEzAZhGP2Fxdu|store_revenue|data-pin=/);
  for (const [, id] of page.matchAll(/href="#(order[\w-]*)"/g)) assert.equal(page.split('id="' + id + '"').length, 2);
  const pin = /<option value="([a-f0-9]{64}:4)"/.exec(page)[1];
  await r.save('/1', { ...trace, pin });
  await r.restart();
  const again = await r.page('/1#order-context');
  assert.match(again, /id="a1-e4" tabindex="-1"><p class="pinned-by">[\s\S]*href="#order-context"/);
  assert.match(again, new RegExp('value="' + pin + '"\\s+selected'));
  assert.equal(fields(again).revision, '2');
  assert.doesNotMatch(again, hidden);
});

test('repeated tool calls keep their own results and hostile content stays inert in independent review', async t => {
  const r = await reader(t), rows = events(r.other);
  const hostile = '</pre><img src="https://tracker.invalid/pixel"><script>alert(1)</script>';
  rows[1].new_messages = [{ role: 'user', content: hostile }, { role: hostile, content: 'unknown text' },
    { role: 'tool', content: [{ private: 'private nested data' }] }];
  rows[3].response.choices[0].message = { role: 'assistant', content: hostile, reasoning_content: 'private scratchpad',
    tool_calls: [{ id: 'one', function: { name: 'lookup', arguments: hostile } }] };
  const call = (intent, id, result) => [
    { type: 'call_intent', turn: 1, tool: 'lookup', call_id: id, arguments: id + hostile },
    { type: 'call_outcome', intent, ran: true, shown: true, result, result_sha256: sha256(result) },
  ];
  rows.splice(4, 0, ...call(4, 'one', 'first ' + hostile), ...call(6, 'two', '["second"]'));
  rows[10].intent = rows[11].intent = 9;
  Object.assign(rows[12], { grade: 'hidden grade', outlier: 'hidden outlier', truth: 'hidden truth' });
  rewrite(r.other, rows);
  await r.restart();
  const response = await r.get('/2'), html = await response.text();
  assert.equal(response.status, 200);
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'; connect-src 'self'/);
  assert.doesNotMatch(csp, /https?:|\*|img-src/);
  assert.match(html, /Unrecognized message[\s\S]*unknown text[\s\S]*Unsupported payload/);
  assert.doesNotMatch(html, /<img|<script>|<[^>]*tracker\.invalid|private nested|private scratchpad|hidden (grade|truth|outlier)/);
  assert.doesNotMatch(html, hidden);
  const pair = seq => html.split(`class="step" id="a1-e${seq}"`)[1].split('class="step"')[0];
  assert.match(pair(4), /Call event 4 · one[\s\S]*one&lt;[\s\S]*Tool result · event 5[\s\S]*first &lt;\/pre&gt;&lt;img/);
  assert.doesNotMatch(pair(4), /second/);
  assert.match(pair(6), /Call event 6 · two[\s\S]*two&lt;[\s\S]*Tool result · event 7[\s\S]*second/);
  assert.match(html, /turn 1 · lookup · event 4[\s\S]*turn 1 · lookup · event 6/);
  rows[5].result += 'tampered';
  rewrite(r.other, rows);
  await r.restart();
  const changed = await r.page('/2');
  assert.match(changed, /Trace unavailable/);
  assert.doesNotMatch(changed, /tracker\.invalid|tampered/);
});

test('exhausted restarts show both attempts in order, including failed calls, with no decision label', async t => {
  const r = await reader(t), [header] = events(r.other);
  const attempt = (header, tool) => [header,
    { type: 'send_intent', turn: 1, send: 1, forced: false, new_messages: [{ role: 'user', content: 'alert' }] },
    { type: 'send_attempt', intent: 1, attempt: 1, http_status: 503, error: 'busy' },
    { type: 'send_attempt', intent: 1, attempt: 2, http_status: 200 },
    { type: 'send_outcome', intent: 1, response: { choices: [{ message: { role: 'assistant', content: null } }] } },
    { type: 'call_intent', turn: 1, tool, call_id: 'c1', arguments: '{bad' },
    { type: 'call_outcome', intent: 5, ran: true, shown: false, harness_error: 'timeout', latency_ms: header.attempt * 500 },
    { type: 'stamp', status: 'crashed', fixed: 'not_run(crashed)', landed: 'not_run(crashed)', realised: 'not_run(crashed)' },
    { type: 'closed', status: 'crashed' }];
  const head = rewrite(r.other, attempt(header, 'first_tool'));
  rewrite(join(r.other, '../restart.jsonl'), attempt({ ...header, attempt: 2, run_id: header.run_id + '-a2',
    restart_of: { run_id: header.run_id, head } }, 'second_tool'));
  await r.restart();
  const html = await r.page('/2');
  assert.match(html, /Both attempts[\s\S]*Attempt 1 · ended crashed[\s\S]*Turn 1 · 2 tries[\s\S]*href="#a1-e5">first_tool<small>Harness error[\s\S]*Attempt 2 · restart · ended crashed[\s\S]*href="#a2-e5">second_tool/);
  assert.match(html, /id="a1-e1"[\s\S]*Try 1 · HTTP 503 · busy\nTry 2 · HTTP 200[\s\S]*id="a1-e5"[\s\S]*\{bad[\s\S]*Error[\s\S]*timeout[\s\S]*id="a2-e5"/);
  assert.doesNotMatch(html, /name="decision"/);
  assert.match(html, /href="#a1-e5">first_tool<small>Failed · event 5 · 500 ms<\/small>[\s\S]*href="#a2-e5">second_tool<small>Failed · event 5 · 1000 ms<\/small>/);
  assert.equal((await r.save('/2', { observation: 'Both timed out' })).status, 200);
  // A log that cannot be put in order shows no partial trace, and notes stay available.
  const detached = attempt(header, 'first_tool');
  detached[5].turn = 7;
  rewrite(join(r.other, '../restart.jsonl'), attempt({ ...header, attempt: 2, run_id: header.run_id + '-a2',
    restart_of: { run_id: header.run_id, head: rewrite(r.other, detached) } }, 'second_tool'));
  await r.restart();
  const failed = await r.page('/2');
  assert.match(failed, /Trace unavailable[\s\S]*name="observation"/);
  assert.doesNotMatch(failed, /first_tool|second_tool|\{bad|timeout/);
});

test('shortening requests nest under their propose call in log order, and the timeline scrolls from its top', () => {
  const request = (seq, extra) => ({ seq, turn: 1, attempts: [{ attempt: 1, http_status: 200 }], reply: seq + 1, calls: [], notes: [], ...extra });
  const call = { seq: 4, tool: 'propose', status: 'ran', arguments: '{}', result: '{}', harness_error: null,
    returned: true, added_to_history: false, delivery: null, included_in: [], replies: [] };
  const history = { status: 'recorded', attempts: [{ attempt: 1, requests: 'unavailable', ended: 'priced_proposal', invocations: [
    request(1, { purpose: 'investigation', forced: false, calls: [call], notes: [{ seq: 9, type: 'proposal', call: 4 }] }),
    request(6, { purpose: 'shorten_summary', parent_call: 4, try: 1 }),
    request(8, { purpose: 'shorten_summary', parent_call: 4, try: 2 })] }] };
  const html = traceExplorer(history, '');
  const order = html => [...html.matchAll(/(?:href|id)="#?(a1-e\d+)"/g)].map(m => m[1]);
  const timeline = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
  assert.deepEqual(order(timeline), ['a1-e1', 'a1-e4', 'a1-e6', 'a1-e8', 'a1-e9']);
  assert.match(timeline, /href="#a1-e6">Summary shortening · try 1[\s\S]*try 2/);
  assert.deepEqual([...html.matchAll(/class="step" id="(a1-e\d+)"/g)].map(m => m[1]), ['a1-e1', 'a1-e4', 'a1-e6', 'a1-e8', 'a1-e9']);
  // The shared header style makes every <nav> a centred flex row, which would hide the top of a long trace.
  assert.match(traceCss, /\.timeline\{display:block/);
});

test('one review per run can pin an exact turn or tool call, restart-safe, idempotent and never guessed', async t => {
  const r = await reader(t), db = () => new DatabaseSync(r.db);
  await r.save('/1', first);
  const page = await r.page('/1');
  const options = [...page.matchAll(/<option value="([a-f0-9]{64}:\d+)"/g)].map(m => m[1]);
  const [head] = options[0].split(':');
  // Requests and tool calls only, in log order. Harness notes and later outcome events are not pin targets.
  assert.deepEqual(options.map(o => o.split(':')[1]), ['1', '4', '6', '9']);
  assert.deepEqual([...page.matchAll(/data-pin="([^"]+)"/g)].map(m => m[1]), options);
  assert.doesNotMatch(page, /<option value="[^"]*" selected/);
  const pinned = { ...fields(page), ...trace, pin: `${head}:4` };
  for (const pin of [`${head}:11`, `${head}:999`, `${'0'.repeat(64)}:4`, '4', `${head}:4:1`])
    assert.equal((await r.post('/1', { ...pinned, pin })).status, 409, pin);
  assert.equal((await r.post('/1', { ...fields(await r.page('/1')), ...first, pin: `${head}:4` })).status, 409);
  const count = () => { const d = db(); try { return d.prepare('SELECT count(*) AS n FROM notes_v1').get().n; } finally { d.close(); } };
  assert.equal(count(), 1);
  assert.equal((await r.post('/1', pinned)).status, 200);
  assert.equal((await r.post('/1', pinned)).status, 200); // The same retry adds nothing.
  assert.equal((await r.post('/1', { ...pinned, pin: `${head}:9` })).status, 409);
  assert.equal(count(), 2);
  await r.restart();
  const saved = await r.page('/1');
  assert.match(saved, /<strong>Pinned step<\/strong> · <a href="#a1-e4">Attempt 1 · turn 1 · store_revenue<\/a>/);
  assert.match(saved, new RegExp(`<option value="${head}:4"\\s+selected>`));
  assert.match(saved, /data-pin="[a-f0-9]{64}:4" aria-pressed="false">Pin as first observable failure/);
  // A correction can move or clear the pin. Every earlier entry stays.
  assert.equal((await r.save('/1', { ...trace, pin: '' })).status, 200);
  const rows = (() => { const d = db(); try { return d.prepare('SELECT data FROM notes_v1 ORDER BY revision').all().map(x => JSON.parse(x.data)); } finally { d.close(); } })();
  assert.deepEqual(rows.map(x => x.pin ?? null), [null, { head, seq: 4 }, null]);
  assert.doesNotMatch(saved, /diagnos|categor/i);
  // A pin the trace no longer offers stays selected and savable, so a later correction cannot drop it silently.
  const d = db();
  try {
    const run = d.prepare('SELECT run_id, head FROM notes_v1 LIMIT 1').get();
    d.prepare('INSERT INTO notes_v1(run_id,head,revision,data) VALUES(?,?,3,?)').run(run.run_id, run.head,
      JSON.stringify({ stage: 'trace', decision: 'no', impression: first.impression, observation: 'old', problem: '', impact: '',
        pin: { head: 'f'.repeat(64), seq: 4 } }));
  } finally { d.close(); }
  const kept = await r.page('/1');
  assert.match(kept, new RegExp(`<option value="${'f'.repeat(64)}:4"\\s+selected>Kept from your last entry`));
  assert.match(kept, /Pinned step<\/strong> · event 4 of attempt ffffffffffff, not in the verified trace/);
  assert.equal((await r.save('/1', { ...trace, pin: `${'f'.repeat(64)}:4` })).status, 200);
  assert.equal((await r.post('/1', { ...fields(await r.page('/1')), ...trace, pin: `${'e'.repeat(64)}:4` })).status, 409);
});

test('the draft and pin survive preview navigation, leaving the page and a failed save', async t => {
  const store = new Map(), listeners = {};
  const values = { binding: 'b1', revision: '1', observation: '', pin: '' };
  const elements = Object.fromEntries(Object.keys(values).map(k => [k, { get value() { return values[k]; }, set value(v) { values[k] = v; } }]));
  const button = {}, status = {}, draft = {}, flag = { hidden: true }, details = { setAttribute(name) { this[name] = true; } };
  const form = { elements, action: '/1', closest: () => null,
    querySelector: q => q === 'output[role=alert]' ? status : q === '.draft-note' ? draft : q.startsWith('[name=') ? { closest: () => details } : button,
    addEventListener: (type, f) => { listeners[type] = f; } };
  let response = { ok: false }, sent = 0;
  const context = { document: { querySelector: q => ({ 'form.notes': form, '[data-draft]': flag })[q], addEventListener() {} }, location: { pathname: '/1', href: 'http://x/1' },
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k),
      get length() { return store.size; }, key: i => [...store.keys()][i] ?? null },
    FormData: class { constructor() { return Object.entries(values); } }, URLSearchParams, URL,
    fetch: async () => (sent++, response), history: { replaceState() {} } };
  const load = () => runInNewContext(saveScript, { ...context });
  store.set('draft:/1:old-revision', '{"observation":"stale"}');
  store.set('draft:/2:b9', '{"observation":"another run"}');
  load();
  assert.deepEqual([...store.keys()], ['draft:/2:b9']); // Only this run's stale revision is dropped.
  store.clear();
  values.observation = 'Halfway through';
  values.pin = 'h:4';
  listeners.change();
  // Typing only keeps a local draft and says so. Nothing reaches the reader until Save is pressed.
  const r = await reader(t);
  await r.save('/1', first);
  const page = await r.page('/1');
  const hash = /class="turn-steps"><li><a href="(#a1-e9)">propose<small>Successful call/.exec(page)[1];
  const on = {}, link = { hash, setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; } };
  const orders = { ...link, hash: '#orders' };
  const explorer = { querySelectorAll: q => q === '.timeline a' ? [orders, link] : [], classList: { toggle() {} } };
  elements.pin.addEventListener = () => {};
  runInNewContext(traceScript, { ...context, document: { getElementById: () => null,
    querySelector: q => ({ '.explorer': explorer, 'select[name=pin]': elements.pin, 'form.notes': form })[q] },
    matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener: (k, f) => { on[k] = f; } });
  context.location.hash = hash;
  on.hashchange();
  assert.equal(link['aria-current'], 'step');
  for (const fragment of ['#orders', '#order-12136', '#order-context', hash]) {
    context.location.hash = fragment;
    on.hashchange();
    assert.equal((fragment === hash ? link : orders)['aria-current'], 'step');
  }
  assert.deepEqual([values.observation, values.pin], ['Halfway through', 'h:4']);
  assert.deepEqual(JSON.parse(store.get('draft:/1:b1')), values);
  assert.equal(sent, 0);
  assert.match(draft.textContent, /^Unsaved draft, kept in this browser only\. Nothing is recorded until you press Save\.$/);
  assert.equal(flag.hidden, false);
  values.observation = values.pin = '';
  listeners.input(); // Back to the saved values: no draft is left behind.
  assert.deepEqual([store.size, flag.hidden, draft.textContent], [0, true, '']);
  values.observation = 'Halfway through';
  values.pin = 'h:4';
  listeners.change();
  values.observation = values.pin = '';
  load(); // Navigating away and back reloads the page and its script.
  assert.deepEqual([values.observation, values.pin], ['Halfway through', 'h:4']);
  assert.match(draft.textContent, /^Restored your unsaved draft\. Unsaved draft, kept/);
  assert.equal(flag.hidden, false);
  assert.equal(details.open, true); // A restored value never stays hidden in a closed section.
  await form.onsubmit({ preventDefault() {} });
  assert.match(status.textContent, /Not saved\. The draft is kept/);
  values.observation = 'Halfway through, edited';
  listeners.input(); // Typing after a failure keeps the warning in view.
  assert.match(status.textContent, /copy this draft first/);
  assert.equal(JSON.parse(store.get('draft:/1:b1')).pin, 'h:4');
  response = { ok: true, text: async () => '/2' };
  context.location.assign = () => {};
  await form.onsubmit({ preventDefault() {} });
  assert.equal(store.size, 0);
  context.localStorage.getItem = () => { throw Error('blocked'); };
  assert.doesNotThrow(load);
});

test('deferral is optional, counted apart as unresolved, never opens the trace and keeps comparison closed', async t => {
  const r = await reader(t), count = () => { const d = new DatabaseSync(r.db); try { return d.prepare('SELECT count(*) AS n FROM deferrals_v1').get().n; } finally { d.close(); } };
  const control = html => Object.fromEntries(new URLSearchParams(/data-defer="([^"]+)"/.exec(html)[1].replaceAll('&amp;', '&')));
  assert.equal(await (await r.post('/2/defer', control(await r.page('/2')))).text(), '/1');
  assert.equal(await (await r.post('/2/defer', control(await r.page('/2')))).text(), '/2'); // Taking a run back stays on it.
  const defer = await r.page('/1');
  assert.match(defer, /Not ready to judge\? Defer this run[\s\S]*<button type="button" class="secondary" data-defer="[^"]+">Defer this run<\/button>/);
  const mark = control(defer);
  assert.equal(mark.deferred, '1');
  for (const bad of [{ ...mark, deferred: 'yes' }, { ...mark, revision: '1' }, { ...mark, binding: fields(defer).binding }])
    assert.equal((await r.post('/1/defer', bad)).status, 409);
  assert.equal((await r.get('/1/defer')).status, 404);
  assert.equal(await (await r.post('/1/defer', mark)).text(), '/2'); // Resume moves past a deferred run.
  assert.equal((await r.post('/1/defer', mark)).status, 200); // A retry adds nothing.
  assert.equal((await r.post('/1/defer', { ...mark, deferred: '0' })).status, 409);
  assert.equal(count(), 3);
  await r.restart();
  const held = await r.page('/1');
  assert.match(held, />Undo deferral<\/button><output role="alert"><\/output>/); // Its own error line, outside the closed form.
  assert.match(held, /Independent review · 0 of 2 complete · 1 deferred, unresolved/);
  assert.match(held, /Deferred · unresolved[\s\S]*>Undo deferral<\/button>/);
  assert.doesNotMatch(held, /class="explorer"|trace\.js|name="observation"/); // Deferring is not a first impression.
  assert.equal(new URL((await r.get('/')).url).pathname, '/2');
  assert.equal(await (await r.save('/2', { observation: 'Run ended here' })).text(), '/1'); // Only the deferred run is left.
  assert.match(await r.page('/2'), /1 of 2 complete · 1 deferred, unresolved[\s\S]*1 deferred run is unresolved\. Comparison opens after all runs are reviewed\./);
  assert.equal((await r.get('/compare/1')).status, 403);
  assert.equal(await (await r.post('/1/defer', control(held))).text(), '/1'); // Taking a run back stays on it.
  assert.equal(await (await r.post('/1/defer', control(await r.page('/1')))).text(), '/1'); // Deferred again: only run left.
  const last = control(await r.page('/1')); // Valid until the run is finished.
  await r.save('/1', first);
  await r.save('/1', trace);
  const done = await r.page('/1');
  assert.match(done, /2 of 2 complete<\/div>/);
  assert.doesNotMatch(done, /data-defer|deferred, unresolved/);
  assert.equal((await r.post('/1/defer', last)).status, 409);
  assert.equal(count(), 5);
  assert.equal((await r.get('/compare/1')).status, 200);
  assert.equal((await r.post('/compare/1/defer', control(held))).status, 404);
});

test('a saved pin and its notes link to each other, and selecting another step never moves the pin', async t => {
  const r = await reader(t);
  await r.save('/1', first);
  const head = /<option value="([a-f0-9]{64}):4"/.exec(await r.page('/1'))[1];
  await r.save('/1', { ...trace, pin: `${head}:4` });
  const page = await r.page('/1');
  assert.match(page, /<div class="entry" id="note-1">[\s\S]*Pinned step<\/strong> · <a href="#a1-e4">/);
  assert.match(page, /<div class="step" id="a1-e4" tabindex="-1"><p class="pinned-by"><strong>Saved pin<\/strong> · <a href="#note-1">your notes, entry 2 \(latest\)<\/a><\/p>/);
  assert.equal(page.match(/class="pinned-by"/g).length, 1);
  await r.save('/1', { ...trace, pin: `${head}:4` }); // Identical: no new entry, so the link still names entry 2.
  await r.save('/1', { ...trace, observation: 'Moved on', pin: `${head}:6` });
  const moved = await r.page('/1');
  assert.match(moved, /id="a1-e4" tabindex="-1"><p class="pinned-by">[^\n]*href="#note-1">your notes, entry 2<\/a>/);
  assert.match(moved, /id="a1-e6" tabindex="-1"><p class="pinned-by">[^\n]*href="#note-2">your notes, entry 3 \(latest\)<\/a>/);

  // In the browser, reading another step changes the fragment only. The pin moves only by its own button.
  const attrs = () => ({ setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; }, focus() {} });
  const links = ['#a1-e4', '#a1-e6'].map(hash => ({ ...attrs(), hash }));
  const pins = ['h:4', 'h:6'].map(pin => ({ ...attrs(), dataset: { pin } }));
  const tabs = [0, 1, 2].map(i => ({ ...attrs(), id: `tab-${i}`, getAttribute: () => `pane-${i}` }));
  const select = { value: 'h:4', addEventListener(type, f) { this.changed = f; }, dispatchEvent() { this.changed(); } };
  const all = { '[role=tab]': tabs, '.timeline a': links, '[data-pin]': pins };
  const explorer = { querySelectorAll: q => all[q] ?? [], classList: { toggle() {} } };
  const location = { hash: '' }, on = {};
  runInNewContext(traceScript, { location, Event: class {},
    document: { querySelector: q => ({ '.explorer': explorer, 'select[name=pin]': select })[q] ?? null,
      getElementById: id => ({ ...attrs(), classList: { toggle() {} }, contains: () => false, id }) },
    matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener: (type, f) => { on[type] = f; } });
  location.hash = '#a1-e6';
  on.hashchange();
  links[1].onclick();
  location.hash = '#note-1'; // A link back to the notes keeps the current step marked.
  on.hashchange();
  links[1].onkeydown({ key: 'ArrowUp', preventDefault() {} });
  tabs[2].onclick();
  assert.equal(links[1]['aria-current'], 'step');
  assert.deepEqual([select.value, pins.map(p => p['aria-pressed'])], ['h:4', ['true', 'false']]);
  pins[1].onclick();
  assert.deepEqual([select.value, pins.map(p => p['aria-pressed'])], ['h:6', ['false', 'true']]);
});

test('narrow-screen keyboard navigation selects the correct pane and focuses order and event fragments', () => {
  let focused;
  const node = id => ({ id, focus() { focused = id; }, setAttribute(k, v) { this[k] = v; },
    removeAttribute(k) { delete this[k]; }, getAttribute() { return 'pane-' + id; } });
  const tabs = [0, 1, 2].map(node);
  const panes = tabs.map((_, i) => ({ ...node('pane-' + i), classList: { toggle() {} }, contains: () => i === 1 }));
  const links = ['orders', 'a1-e3'].map(id => ({ ...node('link-' + id), hash: '#' + id }));
  const all = { '[role=tab]': tabs, '.timeline a': links };
  const explorer = { querySelectorAll: q => all[q] ?? [], classList: { toggle() {} } };
  const location = { hash: '#order-41' }, on = {};
  runInNewContext(traceScript, { location, document: { querySelector: q => q === '.explorer' ? explorer : null,
    getElementById: id => panes.find(p => p.id === id) ?? { ...node(id), classList: { contains: k => k === 'step' } } },
    matchMedia: () => ({ matches: true, addEventListener() {} }), addEventListener: (k, f) => { on[k] = f; } });
  assert.equal(focused, 'order-41');
  assert.equal(tabs[1]['aria-selected'], 'true');
  assert.equal(panes[1].role, 'tabpanel');
  assert.equal(links[0]['aria-current'], 'step');
  tabs[1].onkeydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(focused, 0);
  links[1].onkeydown({ key: 'Home', preventDefault() {} });
  assert.equal(focused, 'link-orders');
  links[0].onclick();
  for (const id of ['orders', 'order-41', 'a1-e3', 'order-41']) {
    location.hash = '#' + id;
    on.hashchange();
    assert.equal(focused, id);
    assert.equal(tabs[1]['aria-selected'], 'true');
  }
});

test('no key shortcut can act while typing: only tabs and timeline links handle keys', () => {
  assert.doesNotMatch(saveScript, /key(down|up|press)/i);
  assert.deepEqual(traceScript.match(/\w+\.onkeydown|key(down|up|press)/gi), ['t.onkeydown', 'a.onkeydown']);
});

const run = file => { const log = verifyChain(readFileSync(file, 'utf8')); return { run_id: log.events[0].run_id, head: log.head }; };
async function reviewBoth(r) {
  await r.save('/1', first);
  await r.save('/1', trace);
  await r.save('/2', { observation: 'Run ended here' });
}

test('the server checks the frozen cohort per run, even when the local count says the batch is done', async t => {
  for (const [name, cohort] of [['mismatched head', ({ file, other }) => [run(file), { ...run(other), head: 'a'.repeat(64) }]],
    ['missing run', ({ file, other }) => [run(file), run(other), { run_id: 'dev-99', head: 'b'.repeat(64) }]]]) {
    const r = await reader(t, paths => ({ batch: 'fixture', cohort: cohort(paths) }));
    await reviewBoth(r);
    const page = await r.page('/1');
    assert.match(page, /2 of 2 complete[\s\S]*These runs do not match the frozen cohort/, name);
    assert.doesNotMatch(page, /Compare outcomes/, name);
    assert.equal((await r.get('/compare/1')).status, 403, name);
  }
  const r = await reader(t, paths => ({ batch: 'fixture', cohort: [run(paths.file), run(paths.other)] }));
  await r.save('/1', first);
  assert.equal((await r.get('/compare/1')).status, 403);
  await r.save('/1', trace);
  await r.save('/2', { observation: 'Run ended here' });
  assert.equal((await r.get('/compare/1')).status, 200); // A single reviewer with a matching cohort can compare.
  // The commitment is read again at each disclosure: one that changes while the reader runs still applies.
  writeFileSync(join(r.commitmentsDir, 'fixture.json'), JSON.stringify({ batch: 'fixture', cohort: [run(r.file)] }));
  assert.equal((await r.get('/compare/1')).status, 403);
  writeFileSync(join(r.commitmentsDir, 'fixture.json'), '{ broken');
  assert.match(await r.page('/1'), /The review commitment cannot be read/);
  assert.equal((await r.get('/compare/1')).status, 403);
  // Read-only modes disclose nothing, so a broken commitment never stops them.
  assert.match(await main(['fixture', '--json', '--from', r.folder], { commitmentsDir: r.commitmentsDir }), /"planned": 2/);
});

test('blind overlap keeps comparison closed until the second reviewer finishes, without showing either side the other notes', async t => {
  const r = await reader(t, ({ file, other }) => ({ batch: 'fixture', cohort: [run(file), run(other)],
    overlap: { reviewer: 'second', runs: [run(file)] } }));
  await reviewBoth(r);
  assert.match(await r.page('/1'), /2 of 2 complete[\s\S]*the second reviewer&#39;s notes are missing or unreadable \(fixture\.second\.sqlite\)/);
  assert.equal((await r.get('/compare/1')).status, 403);

  await r.restart('second');
  assert.equal((await r.get('/2')).status, 404); // Only the committed overlap run, and no assignment is made.
  assert.equal(new URL((await r.get('/')).url).pathname, '/1');
  const blind = await r.page('/1');
  assert.match(blind, /Blind overlap review · 0 of 1 complete/);
  assert.match(blind, /Record first impression/);
  assert.doesNotMatch(blind, /Keep &lt;this&gt;|class="explorer"|I checked the calls/); // None of the owner's notes.
  assert.equal(fields(blind).revision, '0');
  await r.save('/1', { decision: 'yes', impression: 'SECOND-REVIEWER-WORDS' });
  await r.restart(null);
  assert.match(await r.page('/1'), /Blind overlap · 1 of 1 reviews not finished\./);
  await r.restart('second');
  await r.save('/1', { decision: 'yes', impression: 'SECOND-REVIEWER-WORDS', observation: 'SECOND-REVIEWER-WORDS' });
  assert.equal((await r.get('/compare/1')).status, 403); // Comparison stays with the batch owner.
  assert.match(await r.page('/1'), /Comparison stays with the batch owner/);

  await r.restart(null);
  const compared = await r.page('/compare/1');
  assert.match(compared, /Action grade/);
  assert.doesNotMatch(compared, /SECOND-REVIEWER-WORDS/);
  assert.match(await r.page('/1'), /Keep &lt;this&gt; first/);
  // Phase 1 reads the commitment. It creates no assignment file or table.
  assert.deepEqual(readdirSync(r.dir).filter(f => !/-(wal|shm|journal)$/.test(f)).sort(),
    ['batch', 'commitments', 'fixture.second.sqlite', 'fixture.sqlite']);
});

test('a reviewer the commitment does not name, or a broken commitment, cannot start a reader', async t => {
  const r = await reader(t, ({ file, other }) => ({ batch: 'fixture', cohort: [run(file), run(other)],
    overlap: { reviewer: 'second', runs: [run(file)] } }));
  await assert.rejects(r.restart('third'), /No committed blind overlap for reviewer third/);
  for (const broken of [({ file }) => ({ batch: 'fixture', cohort: [run(file)], overlap: { reviewer: 'second', runs: [{ ...run(file), head: 'c'.repeat(64) }] } }),
    ({ file }) => ({ batch: 'other', cohort: [run(file)] }), ({ file }) => ({ batch: 'fixture', cohort: [run(file), run(file)] }),
    () => '{ "batch": "fixture", }'])
    await assert.rejects(reader(t, broken), /Invalid review commitment/);
  await assert.rejects(reader(t, null).then(x => x.restart('second')), /No committed blind overlap/);
});
