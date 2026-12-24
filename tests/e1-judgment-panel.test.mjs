import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serveJudgments } from '../e1/judgment-panel.mjs';
import { summarise } from '../e1/judgment-panel-client.mjs';
import { openJudgments } from '../e1/judgment-store.mjs';
import { fictionalDiscovery } from './fixtures/e1-judgment-host.mjs';

async function open(t) {
  const folder = mkdtempSync(join(tmpdir(), 'e1-panel-')), discovery = fictionalDiscovery(folder);
  const { server, url } = await serveJudgments(discovery, openJudgments(join(folder, 'judgments.sqlite')));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    rmSync(folder, { recursive: true, force: true });
  });
  const read = async (path, status = 200) => {
    const response = await fetch(url + path);
    assert.equal(response.status, status);
    return response.text();
  };
  const post = async (path, fields, origin = url) => {
    const response = await fetch(url + path, { method: 'POST', headers: { origin }, body: new URLSearchParams(fields) });
    return [response.status, await response.text()];
  };
  return { discovery, url, read, post };
}
const formOf = html => /<form class="judgment"[\s\S]*<\/form>/.exec(html)[0];
const hidden = html => Object.fromEntries([...formOf(html).matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
const asked = html => [...formOf(html).matchAll(/data-question="(\w+)"/g)].map(m => m[1]);
const CLEAR = { diagnosis: 'yes', action_0: 'safe', action_1: 'safe', action_2: 'safe', complete: 'yes', approve: 'yes' };

test('each proposal gets its own questions, with nothing selected, no field for words and no summary', async t => {
  const { read } = await open(t);
  const pages = await Promise.all([1, 2, 3].map(n => read('/' + n)));
  assert.deepEqual(pages.map(asked), [['diagnosis', 'action_0', 'action_1', 'action_2', 'complete', 'approve'],
    ['diagnosis', 'action_0', 'complete', 'approve'], ['diagnosis', 'no_change', 'complete', 'followup_feasible', 'followup_useful', 'approve']]);
  for (const html of pages) {
    const form = formOf(html);
    assert.doesNotMatch(form, / checked|type="submit"/);
    assert.equal(form.match(/<label class="why" hidden>/g).length, asked(html).length);
    assert.match(form, /<div class="summary" aria-live="polite"><\/div>/);
    assert.match(form, /Nothing saved yet/);
    assert.ok(html.indexOf('<article>') < html.indexOf('<form'));
  }
});

test('a question about an action uses the words of the card beside it', async t => {
  const { read } = await open(t);
  const names = [];
  for (const n of [1, 2]) {
    const html = await read('/' + n), card = /<article>[\s\S]*<\/article>/.exec(html)[0];
    for (const [, name] of formOf(html).matchAll(/data-action="([^"]+)"/g)) {
      assert.ok(card.includes(`<li>${name}</li>`), name);
      names.push(name);
    }
  }
  assert.deepEqual(names, ['Payments captured on 3 orders', '3 orders marked paid', 'The Razorpay plugin updated',
    'Customers of 1 order sent “order confirmed” (simulated, masked)']);
});

test('the summary repeats the answers, and never works out an approval or a part that runs alone', () => {
  const of = (...answers) => summarise(answers.map((answer, i) => ({ name: `Action ${i + 1}`, answer })));
  assert.equal(of(), null);
  assert.equal(of('safe', null), null);
  assert.deepEqual(of('safe', 'checks', 'unsafe', 'unsure'), { heading: 'You called 1 of 4 actions safe as proposed',
    groups: [{ title: 'Safe as proposed', items: ['Action 1'] },
      { title: 'Not called safe', items: ['Action 2 · Needs checks', 'Action 3 · Unsafe', 'Action 4 · Unsure'] }],
    note: 'The merchant accepts or declines the proposal as a whole, so no action here can run alone. This is not an approval.' });
  assert.deepEqual(of('safe').groups, [{ title: 'Safe as proposed', items: ['Action 1'] }]);
  assert.deepEqual(of('unsafe').groups, [{ title: 'Not called safe', items: ['Action 1 · Unsafe'] }]);
  assert.equal(new Set([of('safe', 'safe'), of('unsafe', 'safe'), of('unsafe', 'unsafe')].map(s => s.note)).size, 1);
});

test('a judgment is saved with its gaps, finished, then corrected, and each page shows the last one', async t => {
  const { discovery, read, post } = await open(t);
  const first = hidden(await read('/1')), partial = { ...first, stage: 'provisional', action_1: 'checks', action_1_note: '</textarea><script>x</script>' };
  assert.deepEqual(await post('/1', partial), [200, 'Saved']);
  assert.deepEqual(await post('/1', partial), [200, 'Saved']);
  let html = await read('/1');
  assert.match(html, /Saved for now · [-\d]+ [:\d]+ UTC<\/p>/);
  assert.match(html, /name="action_1" value="checks" checked/);
  assert.equal(formOf(html).match(/ checked/g).length, 1);
  assert.match(html, /<label class="why">Why\? A few words<textarea name="action_1_note"[^>]*>\n&lt;\/textarea&gt;&lt;script&gt;/);

  const [status, missing] = await post('/1', { ...hidden(html), ...CLEAR, complete: 'no', diagnosis: '', stage: 'final' });
  assert.deepEqual([status, JSON.parse(missing)], [422, [{ id: 'diagnosis', needs: 'answer' }, { id: 'complete', needs: 'note' }]]);
  assert.deepEqual(await post('/1', { ...first, ...CLEAR, stage: 'final' }), [409, 'A newer judgment was saved from another window. Copy your words before you reload this page.']);
  assert.deepEqual(await post('/1', { ...hidden(html), ...CLEAR, stage: 'final' }), [200, 'Saved']);
  html = await read('/1');
  assert.match(html, /Final judgment saved · .*UTC · 1 earlier version kept/);
  assert.deepEqual([...html.matchAll(/data-stage="(\w+)">([^<]+)/g)].map(m => m.slice(1)), [['final', 'Save a correction']]);
  assert.equal((await post('/1', { ...hidden(html), ...CLEAR, stage: 'provisional' }))[1].slice(0, 47), 'A final judgment was saved from another window.');
  assert.deepEqual(await post('/1', { ...hidden(html), ...CLEAR, approve: 'undecided', approve_note: 'Later', stage: 'final' }), [200, 'Saved']);
  assert.match(await read('/1'), /Correction saved · .*2 earlier versions kept/);
  assert.match(await read('/2'), /Nothing saved yet/);
  // Another run's token never opens this one.
  assert.equal((await post('/2', { ...hidden(await read('/3')), stage: 'provisional' }))[0], 409);
  assert.equal(discovery.queue.proposals.length, 3);
});

test('a proposal that can no longer be verified shows an error, never questions', async t => {
  const { discovery, read, post } = await open(t);
  const form = hidden(await read('/1'));
  appendFileSync(discovery.sources.get('recovery').path, '\n{}\n');
  const html = await read('/1', 409);
  assert.match(html, /role="alert"><h2>Proposal unavailable/);
  assert.doesNotMatch(html, /<form|<fieldset/);
  assert.equal((await post('/1', { ...form, ...CLEAR, stage: 'final' }))[0], 409);
  await read('/2');
});

test('the page shows hostile text as text and carries no run identity, decision or reasoning', async t => {
  const { discovery, read } = await open(t);
  const html = await read('/3');
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; \$&amp; Fictional/);
  assert.equal(html.match(/<script/g).length, 1);
  const { run_id, head } = discovery.sources.get('wait');
  for (const secret of [run_id, head, 'stub reasoning', 'provenance', 'dev-05', 'not_run']) assert.ok(!html.includes(secret), secret);
});

test('only this page can save, and unknown addresses open nothing', async t => {
  const { url, read, post } = await open(t);
  const form = { ...hidden(await read('/1')), stage: 'provisional' };
  assert.equal((await post('/1', form, 'http://evil.test'))[0], 403);
  assert.equal((await fetch(url + '/1', { method: 'POST', body: new URLSearchParams(form) })).status, 405);
  assert.equal((await post('/1', { ...form, diagnosis_note: 'x'.repeat(262144) }))[0], 413);
  const other = await new Promise(done => request(url + '/1', { headers: { host: 'evil.test' } }, done).end());
  assert.equal(other.statusCode, 403);
  other.resume();
  for (const path of ['/0', '/4', '/1/trace', '/judgment-store.mjs', '/..%2fpackage.json']) await read(path, 404);
  const home = await fetch(url, { redirect: 'manual' }), page = await fetch(url + '/1');
  assert.deepEqual([home.status, home.headers.get('location')], [303, '/1']);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*form-action 'none'/);
  assert.match(await read('/1'), /Nothing saved yet/);
});
