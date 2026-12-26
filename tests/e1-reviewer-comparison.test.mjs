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

test('the panel stores gaps atomically, checks every disclosure and leaves both originals intact', async t => {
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
      assert.doesNotMatch(page, /Locked original|Separate observation|Invented AI|First merchant words|data-stage="final"/);
      const hidden = Object.fromEntries([...page.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
      const fields = { ...hidden, stage: 'reveal', finding_kind: 'finding', finding_note: 'Second reading' };
      await request(path, 403, { ...fields, stage: 'final' });
      await request(path, 409, { ...fields, binding: judgmentBinding(source, 0, 'previous-grant') });
      permission = null;
      await request(path, 403, fields);
      permission = digest;
      db.exec("CREATE TRIGGER fail BEFORE INSERT ON reveals_v1 BEGIN SELECT RAISE(ABORT,'full'); END");
      await request(path, 409, fields);
      db.exec('DROP TRIGGER fail');
      assert.equal(store.reveal(source), undefined);
      assert.deepEqual(store.history(source), []);
      await request(path, 200, fields);
      await request(path, 200, fields);
      const saved = store.history(source);
      assert.equal(saved.length, 1);
      assert.equal(saved[0].judgment.findings[0].note, 'Second reading');
      assert.ok(Object.values(saved[0].judgment.answers).every(a => a.answer === null));
      const shown = await request(path, 200);
      assert.ok(shown.includes('Locked original for ' + source.run_id));
      assert.match(shown, /Separate observation &lt;script&gt;/);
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
