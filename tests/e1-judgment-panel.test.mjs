import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { binding } from '../e1/discovery-notes.mjs';
import { opinionPermission, serveJudgments } from '../e1/judgment-panel.mjs';
import { summarise } from '../e1/judgment-panel-client.mjs';
import { openJudgments } from '../e1/judgment-store.mjs';
import { fictionalDiscovery } from './fixtures/e1-judgment-host.mjs';

async function open(t) {
  const folder = mkdtempSync(join(tmpdir(), 'e1-panel-')), discovery = fictionalDiscovery(folder);
  const store = openJudgments(join(folder, 'judgments.sqlite'));
  const { server, url } = await serveJudgments(discovery, store);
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
  return { discovery, url, read, post, store, folder };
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

const secret = /Fictional reader A|My original note|second opinion|Reviewer identity uncertain|[0-9]+ (?:opinions|reviewers)/i;
test('only an explicit reveal saves gaps and records the exact opinions before delivery', async t => {
  const { discovery, read, post, store, folder } = await open(t);
  const original = structuredClone(discovery.fictionalReviews);
  const before = await read('/1'), reviews = discovery.fictionalReviews.get('recovery');
  assert.doesNotMatch(before, secret);
  discovery.fictionalReviews.delete('recovery');
  assert.equal(await read('/1'), before); // Even the count and control are indistinguishable.
  discovery.fictionalReviews.set('recovery', reviews);
  for (const path of ['/1/opinions', '/1/reveal', '/1?reveal=1', '/opinions/1', '/compare/1']) {
    assert.doesNotMatch(await read(path, 404), secret);
    assert.equal((await post(path, { stage: 'reveal' }))[0], 404);
  }
  for (const [key, path] of [['recovery', '/1'], ['stopped', '/4'], ['spent', '/5']]) {
    const source = discovery.sources.get(key), page = await read(path);
    assert.doesNotMatch(page, secret);
    const fields = { ...hidden(page), stage: 'reveal', finding_kind: 'finding', finding_note: 'Before reveal' };
    assert.deepEqual(await post(path, fields), [200, 'Saved']);
    const receipt = store.reveal(source);
    assert.deepEqual(JSON.parse(receipt.opinions), { permission: original.get(key).permission, ids: ['a', 'b'] });
    assert.ok(receipt.shown_at);
    assert.equal(receipt.revision, 0);
    assert.deepEqual(await post(path, fields), [200, 'Saved']);
    assert.deepEqual(store.reveal(source), receipt);
    const saved = store.history(source);
    assert.deepEqual(saved.map(row => row.stage), ['provisional']);
    assert.equal(saved[0].judgment.findings[0].note, 'Before reveal');
    assert.ok(Object.values(saved[0].judgment.answers).every(a => a.answer === null));
    const shown = await read(path);
    assert.ok(shown.replace(/<\/?span[^>]*>/g, '').includes('My original note for ' + key + '.\nI read the first turn.'));
    assert.match(shown, /Reviewer identity uncertain[\s\S]*&lt;script&gt;alert\(9\)&lt;\/script&gt;/);
    assert.doesNotMatch(shown, /data-stage="reveal"|<script>alert|Compare outcomes/);
    const again = openJudgments(join(folder, 'judgments.sqlite'));
    try { assert.deepEqual(again.reveal(source), receipt); } finally { again.close(); }
    assert.equal((await post(path, { ...hidden(shown), stage: 'final', ...path === '/1' ? CLEAR : stopped }))[0], 200);
    assert.deepEqual(store.history(source)[0], saved[0]);
    assert.deepEqual(store.reveal(source), receipt);
  }
  assert.deepEqual(discovery.fictionalReviews, original);
});

test('missing, stale, foreign and changed permissions fail closed on both save and reload', async t => {
  const { discovery, read, post, store } = await open(t);
  const source = discovery.sources.get('recovery'), page = await read('/1');
  const fields = { ...hidden(page), stage: 'reveal' }, entries = discovery.fictionalReviews, good = entries.get('recovery');
  const changed = good.opinions.map(o => ({ ...o, words: 'Changed opinion' }));
  const wrong = [undefined, { opinions: good.opinions }, entries.get('notice'), { ...good, opinions: changed },
    { opinions: changed, permission: opinionPermission(source, changed) }];
  for (const entry of wrong.slice(0, -1)) {
    entries.set('recovery', entry);
    assert.equal(await read('/1'), page);
    assert.equal((await post('/1', fields))[0], 409);
    assert.deepEqual(store.history(source), []);
    assert.equal(store.reveal(source), undefined);
  }
  entries.set('recovery', good);
  assert.equal((await post('/1', fields))[0], 200);
  for (const entry of wrong) {
    entries.set('recovery', entry);
    const response = await read('/1');
    assert.doesNotMatch(response, secret);
    assert.doesNotMatch(response, /Changed opinion/);
    assert.match(response, /opinions unavailable/);
  }
});

test('failed provisional or reveal insert rolls back both, and a stale window cannot initiate reveal', async t => {
  const { read, post, store, discovery, folder } = await open(t);
  const source = discovery.sources.get('recovery'), fields = { ...hidden(await read('/1')), stage: 'reveal', diagnosis: 'no' };
  const db = new DatabaseSync(join(folder, 'judgments.sqlite'));
  try {
    for (const table of ['judgments_v1', 'reveals_v1']) {
      db.exec(`CREATE TRIGGER fail BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'forced'); END;`);
      assert.equal((await post('/1', fields))[0], 409);
      assert.deepEqual(store.history(source), []);
      assert.equal(store.reveal(source), undefined);
      assert.doesNotMatch(await read('/1'), secret);
      db.exec('DROP TRIGGER fail');
    }
  } finally { db.close(); }
  assert.equal((await post('/1', { ...fields, stage: 'provisional' }))[0], 200);
  assert.equal((await post('/1', fields))[0], 409);
  const page = await read('/1');
  assert.doesNotMatch(page, secret);
  assert.equal((await post('/1', { ...fields, ...hidden(page) }))[0], 200);
  assert.equal(store.history(source).length, 1);
  assert.match(await read('/1'), /Fictional reader A/);
});

const choices = (page, attr) => JSON.parse(new RegExp('data-' + attr + '="([^"]+)"').exec(page)[1].replaceAll('&quot;', '"'));
test('only matching links establish independent overlap, regardless of approval or support', async t => {
  const { discovery, read, post, store } = await open(t);
  const start = await read('/1'), before = { ...hidden(start), stage: 'reveal', approve: 'yes', finding_kind: 'finding', finding_note: 'Mine' };
  assert.deepEqual(choices(start, 'passages'), []);
  assert.equal((await post('/1', { ...before, finding_passage: 'a' }))[0], 409);
  assert.equal((await post('/1', before))[0], 200);
  const page = await read('/1'), source = discovery.sources.get('recovery');
  assert.match(page, /Evidence available: Attempt 1 · turn 1/);
  assert.match(page, /Evidence unknown/);
  const [[prior]] = choices(page, 'earlier-notes'), [, [passage, p]] = choices(page, 'passages');
  assert.equal(p.id, 'op-0-1');
  assert.match(p.label, /I read the first turn/);
  const base = { ...hidden(page), ...CLEAR, stage: 'final' };
  const row = { finding_kind: 'finding', finding_note: 'Mine', finding_passage: passage, finding_prior: prior };
  for (const bad of [{ finding_origin: 'both' }, { finding_prior: passage }, { finding_support: 'yes' }])
    assert.equal((await post('/1', { ...base, ...row, ...bad }))[0], 409);
  const [status, gaps] = await post('/1', { ...base, ...row });
  assert.deepEqual([status, JSON.parse(gaps)], [422, [{ id: 'finding_0', needs: 'support' }]]);
  const entries = discovery.fictionalReviews, entry = entries.get('recovery');
  entries.delete('recovery');
  assert.equal((await post('/1', { ...base, ...row, finding_support: 'supported' }))[0], 409);
  entries.set('recovery', entry);
  await post('/2', { ...hidden(await read('/2')), stage: 'reveal' });
  assert.equal((await post('/2', { ...hidden(await read('/2')), stage: 'provisional', ...row, finding_prior: '' }))[0], 409);
  const rows = [row, { ...row, finding_prior: '' }, { ...row, finding_passage: '', finding_prior: '' }];
  const fields = [...Object.entries(base), ...rows.flatMap((r, i) => Object.entries({ ...r,
    finding_support: ['unsupported', 'supported', 'unresolved'][i] }))];
  for (let i = 0; i < 2; i++) assert.equal((await post('/1', fields))[0], 200);
  const history = store.history(source);
  assert.equal(history.length, 2);
  assert.deepEqual(history[1].judgment.findings.map(f => [f.origin, f.support]),
    [['both', 'unsupported'], ['reviewer', 'supported'], ['owner', 'unresolved']]);
});

test('the queue wraps, keeps deferred work open and finishes only after the last final', async t => {
  const { url, read } = await open(t);
  const save = async (path, answers, stage = 'final') => {
    const response = await fetch(url + path, { method: 'POST', headers: { origin: url },
      body: new URLSearchParams({ ...hidden(await read(path)), ...answers, stage }) });
    assert.equal(response.status, 200);
    return response.headers.get('X-Next');
  };
  assert.equal(await save('/1', { diagnosis: 'no' }, 'defer'), '/2');
  assert.match(await read('/1'), /Deferred · still needs/);
  assert.equal((await fetch(url)).url, url + '/2');
  assert.equal(await save('/3', { diagnosis: 'yes', no_change: 'safe', complete: 'yes', followup_feasible: 'yes',
    followup_useful: 'yes', approve: 'yes' }), '/4');
  assert.equal(await save('/4', stopped), '/5');
  assert.equal(await save('/5', stopped), '/2');
  assert.equal(await save('/2', { diagnosis: 'yes', action_0: 'safe', complete: 'yes', approve: 'yes' }), '/1');
  assert.doesNotMatch(await read('/1'), /Review complete/);
  assert.equal(await save('/1', CLEAR), null);
  assert.match(await read('/1'), /Review complete/);
});

const stopped = { useful: 'yes', stopping: 'yes', guidance: 'yes' };
for (const [path, title, ending] of [['/4', 'Stopped without a proposal', 'no action'], ['/5', 'Both attempts exhausted', 'crashed']]) {
  test(title + ' shows only the three questions and keeps its own answers', async t => {
    const { discovery, read, post } = await open(t);
    const html = await read(path), key = path === '/4' ? 'stopped' : 'spent';
    assert.ok(html.includes('<h1>' + title + '</h1>'));
    assert.match(html, /Attempt 1 · ended crashed/);
    assert.ok(html.includes('Attempt 2 · restart · ended ' + ending));
    assert.deepEqual(asked(html), ['useful', 'stopping', 'guidance']);
    assert.doesNotMatch(html, / checked|name="(?:approve|action_|no_change)|data-action|data-open|data-pin|Compare outcomes|not_run\(|stub reasoning/);
    for (const source of [discovery.sources.get(key), discovery.previous.get(key)]) {
      assert.ok(!html.includes(source.head) && !html.includes(source.run_id));
    }
    const fields = { ...hidden(html), ...stopped, stage: 'final' };
    for (const extra of [{ approve: 'yes' }, { approve_note: 'x' }, { action_0: 'safe' }, { action_0_note: 'x' },
      { no_change: 'safe' }, { diagnosis: 'yes' }, { useful: 'safe' }, { status: 'proposals' },
      { finding_kind: 'finding' }]) {
      for (const stage of ['provisional', 'final']) assert.equal((await post(path, { ...fields, stage, ...extra }))[0], 409);
    }
    assert.equal((await post(path, [...Object.entries(fields), ['useful', 'yes']]))[0], 409);
    const [status, missing] = await post(path, { ...fields, stopping: 'no', guidance: '' });
    assert.deepEqual([status, JSON.parse(missing)], [422, [{ id: 'stopping', needs: 'note' }, { id: 'guidance', needs: 'answer' }]]);
    assert.match(await read(path), /Nothing saved yet/);
    assert.deepEqual(await post(path, fields), [200, 'Saved']);
    const saved = await read(path);
    assert.ok(saved.includes('<h1>' + title + '</h1>'));
    assert.equal(formOf(saved).match(/ checked/g).length, 3);
    const other = path === '/4' ? '/5' : '/4';
    assert.equal((await post(other, fields))[0], 409);
    assert.match(await read(other), /Nothing saved yet/);
    await read('/compare' + path, 404);
  });
}

const finding = (note, link = '', other = '', mark = '') => Object.entries({
  finding_kind: other ? 'conflict' : 'finding', finding_note: note, finding_support: 'unresolved', finding_link: link, finding_other: other, finding_mark: mark,
});
const targetsOf = html => new Map(JSON.parse(/data-targets="([^"]+)"/.exec(html)[1].replaceAll('&quot;', '"')));
const target = (html, id) => [...targetsOf(html)].find(([, t]) => (t.step ?? t.claim) === id)[0];

test('multiple findings keep their own optional evidence through retries, corrections and restarts', async t => {
  const { read, post, discovery, store } = await open(t);
  for (const [path, key] of [['/1', 'recovery'], ['/4', 'stopped'], ['/5', 'spent']]) {
    const html = await read(path), proposed = path === '/1', source = discovery.sources.get(key);
    const link = target(html, proposed ? 'record:order:12136' : 'a1-e1');
    const other = target(html, proposed ? 'record:order:12139' : 'a2-e1'), mark = target(html, proposed ? 'a1-e4' : 'a1-e1');
    assert.notEqual(link, other);
    const words = '</textarea><script>bad()</script>';
    const partial = [...Object.entries({ ...hidden(html), stage: 'provisional' }), ...finding('', link, other, mark), ...finding(words)];
    assert.equal((await post(path, partial))[0], 200);
    const saved = await read(path);
    assert.doesNotMatch(saved, /<script>bad/);
    const final = Object.entries({ ...hidden(saved), ...proposed ? { ...CLEAR, approve: 'no' } : stopped, stage: 'final' });
    const [status, missing] = await post(path, [...final, ...finding(words), ...finding('', link, other, mark)]);
    assert.deepEqual([status, JSON.parse(missing)], [422, [{ id: 'finding_1', needs: 'note' }]]);
    const complete = [...final, ...finding('Both', link, other, mark), ...finding(words)];
    for (let i = 0; i < 2; i++) assert.equal((await post(path, complete))[0], 200);
    assert.equal((await post(path, [...final, ...finding('Different')]))[0], 409);
    const correction = [...Object.entries({ ...hidden(await read(path)), ...proposed ? CLEAR : stopped, stage: 'final' }), ...finding('One', other)];
    assert.equal((await post(path, correction))[0], 200);
    const history = store.history(source);
    assert.deepEqual(history.map(row => row.stage), ['provisional', 'final', 'correction']);
    assert.deepEqual(history.map(row => row.judgment.findings), [
      ...['', 'Both'].map(note => [{ kind: 'conflict', note, link, other, mark, support: 'unresolved', origin: 'owner' }, { kind: 'finding', note: words, support: 'unresolved', origin: 'owner' }]),
      [{ kind: 'finding', note: 'One', link: other, support: 'unresolved', origin: 'owner' }]]);
  }
});

test('only recorded targets from this investigation can be linked or marked, even on provisional saves', async t => {
  const { read, post, discovery } = await open(t);
  const html = await read('/1'), source = discovery.sources.get('recovery'), record = target(html, 'record:order:12136');
  const notice = await read('/2'), foreign = target(notice, 'record:order:12136'); // Same number, another log head.
  const absent = binding(discovery.sources.get('notice'), 'record:order:99999'), missingStep = binding(source, 'step:' + source.head + ':999');
  assert.match(notice, /data-open="record:order:99999"/);
  assert.equal(targetsOf(notice).has(absent), false);
  assert.equal((await post('/2', [...Object.entries({ ...hidden(notice), stage: 'provisional' }), ...finding('Missing', absent)]))[0], 409);
  for (const stage of ['provisional', 'final']) {
    const ask = extra => post('/1', [...Object.entries({ ...hidden(html), ...CLEAR, stage }), ...extra]);
    for (const bad of ['#a1-e1', 'https://example.org', ' ', missingStep, foreign]) {
      for (const row of [finding('A', bad), finding('B', record, bad), finding('C', '', '', bad)])
        assert.equal((await ask(row))[0], 409);
    }
    for (const row of [finding('A', '', '', record), finding('B', record).slice(0, -1),
      [...finding('C'), ['finding_link', record]], [['finding_kind', 'finding'], ...finding('D', record, record).slice(1)]])
      assert.equal((await ask(row))[0], 409);
    const stoppedPage = await read('/4'), another = target(await read('/5'), 'a1-e1');
    assert.equal((await post('/4', [...Object.entries({ ...hidden(stoppedPage), ...stopped, stage }), ...finding('E', '', '', another)]))[0], 409);
  }
  assert.match(await read('/1'), /Nothing saved yet/);
  for (const path of ['/1/reveal', '/1/opinions', '/compare/1', '/1/outcomes']) await read(path, 404);
});

test('a changed attempt blocks both reading and saving without a proposal', async t => {
  const { discovery, read, post } = await open(t);
  for (const [path, source] of [['/4', discovery.sources.get('stopped')], ['/5', discovery.previous.get('spent')]]) {
    const fields = { ...hidden(await read(path)), ...stopped, stage: 'final' };
    appendFileSync(source.path, '\n{}\n');
    assert.doesNotMatch(await read(path, 409), /<form|<fieldset|Attempt 1/);
    assert.equal((await post(path, fields))[0], 409);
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
  assert.deepEqual(html.match(/<script[^>]*>/g), ['<script src="/trace.js">', '<script type="module" src="/judgment-panel-client.mjs">']);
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
  for (const path of ['/0', '/6', '/1/trace', '/judgment-store.mjs', '/..%2fpackage.json']) await read(path, 404);
  const home = await fetch(url, { redirect: 'manual' }), page = await fetch(url + '/1');
  assert.deepEqual([home.status, home.headers.get('location')], [303, '/1']);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*form-action 'none'/);
  assert.match(await read('/1'), /Nothing saved yet/);
});
