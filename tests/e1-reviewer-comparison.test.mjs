import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { serveJudgments } from '../e1/judgment-panel.mjs';
import { judgmentBinding, openJudgments } from '../e1/judgment-store.mjs';
import { comparisonDigest, comparisonQueue } from '../e1/reviewer-comparison.mjs';
import { inventedComparison } from './fixtures/e1-comparison-host.mjs';

function setup(t) {
  const folder = mkdtempSync(join(tmpdir(), 'comparison-'));
  const { inputs, cohort } = inventedComparison(folder);
  t.after(() => { inputs.owner.close(); rmSync(folder, { recursive: true, force: true }); });
  return { inputs, cohort, finish: () => inputs.owner.finish(cohort, inputs.owner.snapshot(cohort)) };
}

test('comparison requires both complete passes, matching frozen identities and separate permission', t => {
  const { inputs, finish } = setup(t);
  assert.throws(() => comparisonDigest(inputs));
  finish();
  const digest = comparisonDigest(inputs);
  for (const grant of [null, true, inputs.commitment]) assert.throws(() => comparisonQueue(inputs, () => grant));
  const rows = inputs.results();
  const changed = patch => [{ ...rows[0], ...patch }, ...rows.slice(1)];
  for (const invalid of [rows.slice(1), [...rows, rows[0]], [rows[1], ...rows.slice(1)],
    changed({ head: rows[1].head }), changed({ stage: 'draft' }), changed({ observation: ' ' }), changed({ cited: [] }),
    changed({ pin: 'missing' }), changed({ delivered: [] }), changed({ undisclosed: [] }),
    changed({ ending: 'exhausted' }), changed({ impression: null })]) {
    assert.throws(() => comparisonDigest({ ...inputs, results: () => invalid }));
  }
  assert.throws(() => comparisonQueue({ ...inputs, results: () => changed({ observation: 'replaced' }) }, () => digest));
  assert.throws(() => comparisonDigest({ ...inputs, commitment: '0'.repeat(64) }));
});

test('the reveal takes no answers, saves atomically, checks every disclosure and leaves both originals intact', async t => {
  const { inputs, cohort, finish } = setup(t);
  finish();
  const digest = comparisonDigest(inputs);
  let permission = digest;
  const panel = comparisonQueue(inputs, () => permission);
  const file = join(inputs.root, 'judgments.sqlite'), store = openJudgments(file);
  const { server, url } = await serveJudgments(panel, store);
  const db = new DatabaseSync(file);
  const before = inputs.owner.snapshot(cohort), originals = structuredClone(inputs.results());
  const request = async (path, status, fields) => {
    const r = await fetch(url + path, fields && { method: 'POST', headers: { origin: url }, body: new URLSearchParams(fields) });
    assert.equal(r.status, status);
    return r.text();
  };
  try {
    assert.equal(panel.sources.size, 12);
    for (const path of ['/13', '/1/reveal', '/1?stage=reveal']) await request(path, 404);
    for (const [path, group] of [['/1', 'proposals'], ['/9', 'no_proposal'], ['/11', 'exhausted']]) {
      const source = panel.sources.get(panel.queue[group][0]);
      const page = await request(path, 200);
      const unseen = /Locked original|Separate observation|Invented AI|First merchant words/;
      assert.doesNotMatch(page, unseen);
      // One button, with no question and nowhere to write a finding.
      assert.deepEqual([...page.matchAll(/data-stage="(\w+)"/g)].map(m => m[1]), ['reveal']);
      assert.doesNotMatch(page, /data-question|type="radio"|<textarea|add-finding/);
      const hidden = Object.fromEntries([...page.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
      const fields = { ...hidden, stage: 'reveal' }, question = path === '/1' ? 'diagnosis' : 'useful';
      for (const stage of ['final', 'provisional', 'defer']) await request(path, 403, { ...fields, stage, [question]: 'yes' });
      for (const answer of [{ [question]: 'yes' }, { [question]: '' }, { pair: 'resolved' }, { finding_kind: 'finding', finding_note: 'Early' },
        { finding_prior: 'absent' }]) assert.doesNotMatch(await request(path, 409, { ...fields, ...answer }), unseen);
      await request(path, 409, { ...fields, binding: judgmentBinding(source, 0, 'previous-grant') });
      permission = null;
      await request(path, 403, fields);
      permission = digest;
      for (const table of ['judgments_v1', 'reveals_v1']) {
        db.exec(`CREATE TRIGGER fail BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'full'); END`);
        assert.doesNotMatch(await request(path, 409, fields), unseen);
        db.exec('DROP TRIGGER fail');
        assert.doesNotMatch(await request(path, 200), unseen);
        assert.equal(store.reveal(source), undefined);
        assert.deepEqual(store.history(source), []);
      }
      await request(path, 200, fields);
      const saved = store.history(source), receipt = store.reveal(source);
      assert.equal(saved.length, 1);
      assert.equal(saved[0].stage, 'provisional');
      assert.deepEqual(saved[0].judgment.findings, []);
      assert.ok(Object.values(saved[0].judgment.answers).every(a => a.answer === null && a.note === ''));
      // A retry, and a second click from a reloaded page, add nothing.
      await request(path, 200, fields);
      await request(path, 200, { ...fields, revision: 1, binding: judgmentBinding(source, 1, digest) });
      assert.deepEqual([store.history(source), store.reveal(source)], [saved, receipt]);
      const shown = await request(path, 200);
      assert.ok(shown.includes('Locked original for ' + source.run_id));
      assert.match(shown, /Separate observation &lt;script&gt;/);
      assert.match(shown, /No decision saved yet/);
      assert.match(shown, /data-question="pair"[\s\S]*id="add-finding"[\s\S]*data-stage="final"/);
      assert.doesNotMatch(shown, /data-stage="reveal"|second reading|earlier answers/i);
      assert.match(shown, /delivered \(1\)/);
      assert.ok(shown.includes(source.head + ':1'));
      assert.equal(shown.includes('First merchant words'), path === '/1');
      assert.equal(shown.includes('Other merchant words'), path === '/1');
      assert.doesNotMatch(shown, /Compare outcomes|action_grade|watch_result/);
      permission = 'stale';
      assert.doesNotMatch(await request(path, 403), /Locked original|Separate observation/);
      permission = digest;
      const last = inputs.results().at(-1);
      last.observation += 'changed';
      await request(path, 403);
      last.observation = originals.at(-1).observation;
    }
    assert.equal(inputs.owner.snapshot(cohort), before);
    assert.deepEqual(inputs.results(), originals);
  } finally {
    db.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
});

test('adjudication credits the locked originals only and counts each final pair once', async t => {
  const { inputs, cohort, finish } = setup(t);
  finish();
  const digest = comparisonDigest(inputs), panel = comparisonQueue(inputs, () => digest);
  const store = openJudgments(':memory:'), { server, url } = await serveJudgments(panel, store);
  const original = inputs.owner.snapshot(cohort), ai = structuredClone(inputs.results());
  const clear = { diagnosis: 'yes', action_0: 'safe', action_1: 'safe', action_2: 'safe', complete: 'yes', approve: 'yes' };
  const get = async n => (await fetch(url + '/' + n)).text();
  const post = async (n, fields, status = 200) => {
    const response = await fetch(url + '/' + n, { method: 'POST', headers: { origin: url }, body: new URLSearchParams(fields) });
    assert.equal(response.status, status, await response.text());
  };
  const hidden = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
  const choices = (html, name) => JSON.parse(html.split('data-' + name + '="')[1].split('"')[0].replaceAll('&quot;', '"'));
  async function reveal(n) {
    await post(n, { ...hidden(await get(n)), stage: 'reveal' });
    const html = await get(n), lines = choices(html, 'passages');
    assert.ok(lines.every(([, p]) => !/Enough evidence:|Revision \d|Pin:/.test(p.label)));
    const owner = lines.find(([, p]) => p.side === 'owner' && p.label.includes('Locked original'))[0];
    const passage = lines.find(([, p]) => p.side === 'ai' && p.label.includes('Separate observation'))[0];
    const [[link], [other]] = choices(html, 'targets');
    assert.deepEqual([choices(html, 'earlier-notes'), choices(html, 'saved')], [[], []]);
    return { owner, passage, link, other };
  }
  try {
    const revealPage = await get(1);
    const { owner, passage, link, other } = await reveal(1);
    const source = panel.sources.get(panel.queue.proposals[0]), before = store.history(source)[0];
    const receipt = store.reveal(source);
    const common = { ...clear, pair: 'resolved', stage: 'final', finding_kind: 'finding', finding_note: 'Issue',
      finding_support: 'supported', finding_link: link, finding_other: '', finding_mark: '' };
    const form = { ...hidden(await get(1)), ...common, finding_owner: owner, finding_passage: passage };
    await post(1, { ...form, finding_owner: passage }, 409);
    await post(1, { ...form, finding_passage: owner }, 409);
    for (const prior of ['', 'absent']) await post(1, { ...form, finding_prior: prior }, 409);
    await post(1, { ...form, finding_link: '' }, 422);
    await post(1, { ...form, finding_kind: 'conflict', finding_other: link }, 422);
    await post(1, { ...form, finding_support: 'unresolved' }, 422);
    await post(1, { ...form, stage: 'provisional' });
    assert.match(await get(1), /0 of 12 pairs adjudicated/);
    for (const [fields, origin, credit] of [
      [{ finding_owner: owner, finding_passage: passage }, 'both', 'agreement'],
      [{ finding_owner: owner }, 'human', 'human'],
      [{ finding_passage: passage }, 'ai', 'ai'],
      [{}, 'neither', 'later'],
      [{ finding_owner: owner, finding_support: 'unsupported' }, 'human', 'unsupported'],
      [{ finding_passage: passage, finding_kind: 'conflict', finding_other: other,
        finding_support: 'unresolved', pair: 'unresolved', pair_note: 'Conflicting records' }, 'ai', 'unresolved'],
    ]) {
      const answer = { ...hidden(await get(1)), ...common, ...fields };
      const count = store.history(source).length;
      await post(1, answer);
      await post(1, answer);
      const saved = store.history(source), last = saved.at(-1);
      assert.equal(saved.length, count + 1);
      assert.equal(last.stage, count === 2 ? 'final' : 'correction');
      assert.equal(last.judgment.findings[0].origin, origin);
      assert.equal(last.judgment.findings[0].credit, credit);
      assert.match(await get(1), /1 of 12 pairs adjudicated/);
    }
    const retry = store.history(source);
    await post(1, { ...hidden(revealPage), stage: 'reveal' });
    assert.deepEqual(store.history(source), retry);
    const second = await reveal(2);
    const foreign = { ...hidden(await get(2)), ...common, finding_passage: second.passage, finding_link: second.link };
    await post(2, { ...foreign, finding_owner: owner }, 409);
    await post(2, foreign);
    assert.equal(store.history(panel.sources.get(panel.queue.proposals[1])).at(-1).judgment.findings[0].credit, 'ai');
    assert.match(await get(2), /2 of 12 pairs adjudicated/);
    assert.deepEqual(store.history(source)[0], before);
    assert.deepEqual(store.reveal(source), receipt);
    assert.equal(inputs.owner.snapshot(cohort), original);
    assert.deepEqual(inputs.results(), ai);
  } finally {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
});
