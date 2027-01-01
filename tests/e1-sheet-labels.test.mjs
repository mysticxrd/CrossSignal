import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openPhase2 } from '../e1/phase-2-check.mjs';
import { sheetLabels } from '../e1/sheet-labels.mjs';
import { decide, hiddenFields } from './fixtures/e1-comparison-host.mjs';
import { inventedPhase2 } from './fixtures/e1-phase-2-files.mjs';
import { sheetPanel } from './fixtures/e1-sheet-host.mjs';

const CHANGED = 'changed by you in the panel', UNSTATED = 'from the sheet, author not stated';
const CHECKED = 'checked by Claude, delegated by you 2026-12-31', MATCHED = 'match decided by Claude, delegated 2026-12-31';
const KEPT = 'you answered, 2027-01-01: "keep it"';
const unescape = text => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const data = (html, name) => JSON.parse(unescape(html.split(`data-${name}="`)[1].split('"')[0]));
const get = async (url, n) => (await fetch(`${url}/${n}`)).text();

// What the browser would send for the page as it stands: the checked answers, the notes and the findings.
function filled(html, { stage = 'final', answers = {}, findings = rows => rows } = {}) {
  const form = new URLSearchParams({ ...hiddenFields(html), stage });
  for (const [, name, value] of html.matchAll(/type="radio" name="(\w+)" value="(\w+)" checked/g)) form.set(name, value);
  for (const [, name, value] of html.matchAll(/<textarea name="(\w+_note)"[^>]*>\n([^<]*)</g)) form.set(name, unescape(value));
  for (const [name, value] of Object.entries(answers)) form.set(name, value);
  for (const f of findings(data(html, 'saved')))
    for (const key of ['draft', 'kind', 'note', 'owner', 'passage', 'support', 'link', 'other', 'mark']) form.append('finding_' + key, f[key] ?? '');
  return form;
}
const post = (url, n, body) => fetch(`${url}/${n}`, { method: 'POST', headers: { origin: url }, body });

async function setup(t, change) {
  const folder = mkdtempSync(join(tmpdir(), 'sheet-labels-')), invented = await inventedPhase2(folder), open = [];
  t.after(async () => {
    for (const panel of open) await panel.stop();
    rmSync(folder, { recursive: true, force: true });
  });
  const start = async () => open[open.push(await sheetPanel(invented, change)) - 1];
  const rows = n => {
    const db = new DatabaseSync(invented.files.judgments, { readOnly: true }), { run_id } = invented.runs[n - 1];
    try { return db.prepare('SELECT stage, data FROM judgments_v1 WHERE run_id = ? ORDER BY revision').all(run_id).map(r => ({ stage: r.stage, ...JSON.parse(r.data) })); } finally { db.close(); }
  };
  return { ...invented, start, rows, stop: () => open.pop().stop() };
}

test('the sheet stays off the page until the reveal, and a reveal saves an empty row', async t => {
  const { start, rows } = await setup(t), { url } = await start();
  const sealed = await get(url, 2);
  for (const text of ['Invented note', 'Invented doubt', 'Invented summary', 'Invented strength', 'your sheet', 'invented AI', '2.1', 'data-draft'])
    assert.ok(!sealed.includes(text), text);
  const early = await post(url, 2, new URLSearchParams({ ...hiddenFields(sealed), stage: 'final', finding_draft: '2.1' }));
  assert.deepEqual([early.status, await early.text()], [403, 'Comparison unavailable.']);
  const smuggled = await post(url, 2, new URLSearchParams({ ...hiddenFields(sealed), stage: 'reveal', finding_draft: '2.1' }));
  assert.equal(smuggled.status, 409);
  assert.deepEqual(rows(2), []);
  await decide(url, 2, 1);
  const [row, ...more] = rows(2);
  assert.deepEqual([row.stage, row.findings, row.labels, more], ['provisional', [], undefined, []]);
  assert.ok(Object.values(row.answers).every(a => a.answer === null && a.note === ''));
  const open = await get(url, 2);
  assert.match(open, /Filled in from your sheet\. Nothing is saved until you save\./);
  assert.match(open, /Left out, as your sheet marks: 2\.2/);
  assert.match(open, /How to read the labels<\/summary><p class="note words">- You answered: most of these were drafted by an invented AI/);
});

test('an untouched save holds the sheet’s own answers and labels, and no changes', async t => {
  const { start, stop, rows } = await setup(t), { url, sheet } = await start(), html = await get(url, 1), body = filled(html);
  assert.equal((await post(url, 1, body)).status, 200);
  const [, { labels, ...saved }, ...more] = rows(1);
  assert.deepEqual(more, []);
  assert.equal(saved.stage, 'final');
  assert.deepEqual(saved.answers, {
    diagnosis: { answer: 'partly', note: 'Invented doubt' }, action_0: { answer: 'checks', note: 'Invented check' },
    action_1: { answer: 'safe', note: '' }, action_2: { answer: 'safe', note: '' }, complete: { answer: 'yes', note: '' },
    approve: { answer: 'no', note: 'Invented reason' }, pair: { answer: 'resolved', note: 'Invented summary' } });
  assert.deepEqual(saved.findings.map(f => [f.kind, f.note, Boolean(f.owner), Boolean(f.passage), f.support]),
    [['finding', 'Invented note 1', true, true, 'supported'], ['finding', 'Second invented note', false, true, 'supported']]);
  assert.ok(saved.findings.every(f => !('draft' in f)));
  const mine = 'from your judgment', answered = 'you answered, 2027-01-01';
  assert.deepEqual(labels, { sheet: sheet.digest, reading: sheet.reading,
    answers: { diagnosis: { answer: answered, note: UNSTATED }, action_0: { answer: mine, note: UNSTATED }, action_1: { answer: mine },
      action_2: { answer: mine }, complete: { answer: mine }, approve: { answer: answered, note: UNSTATED },
      pair: { answer: 'decided by Claude, delegated by you 2026-12-31', note: UNSTATED } },
    findings: [{ sheet: '1.1', note: UNSTATED, match: MATCHED, support: CHECKED, link: UNSTATED },
      { sheet: '1.2', note: UNSTATED, match: KEPT, support: CHECKED, link: UNSTATED }],
    removed: [], leftOut: [] });

  // The same save sent twice adds nothing, and the record survives a restart.
  assert.equal((await post(url, 1, body)).status, 200);
  await stop();
  await start();
  assert.equal(rows(1).length, 2);
});

test('a saved form opens from the save, and a correction relabels only what it changed', async t => {
  const { start, stop, rows } = await setup(t);
  let { url } = await start();
  const first = filled(await get(url, 1), { stage: 'provisional', answers: { complete: 'no', complete_note: 'My doubt' },
    findings: ([one, two]) => [{ note: 'My own finding', kind: 'finding', support: 'supported', link: one.link }, { ...two, support: 'unresolved' }] });
  assert.equal((await post(url, 1, first)).status, 200);
  const { labels } = rows(1)[1];
  assert.deepEqual(labels.answers.complete, { answer: CHANGED, note: CHANGED });
  assert.deepEqual(labels.findings, [{ sheet: null, finding: 'added by you in the panel' },
    { sheet: '1.2', note: UNSTATED, match: KEPT, support: CHANGED, link: UNSTATED }]);
  assert.deepEqual(labels.removed, ['1.1']);

  await stop();
  ({ url } = await start());
  const html = await get(url, 1);
  assert.match(html, /This form started from your sheet\./);
  assert.ok(!html.includes('Nothing is saved until you save'));
  assert.deepEqual(data(html, 'saved').map(f => [f.draft, f.note, f.support]), [[null, 'My own finding', 'supported'], ['1.2', 'Second invented note', 'unresolved']]);
  const restored = filled(html, { answers: { complete: 'yes', complete_note: '' }, findings: ([mine, two]) => [mine, { ...two, support: 'supported' }] });
  assert.equal((await post(url, 1, restored)).status, 200);
  const last = rows(1)[2].labels;
  assert.deepEqual([last.answers.complete, last.findings[1].support, last.removed], [{ answer: 'from your judgment' }, CHECKED, ['1.1']]);
});

test('labels sent by the browser are refused or ignored', async t => {
  const { start, rows } = await setup(t), { url } = await start(), html = await get(url, 1);
  for (const findings of [([a, b]) => [{ ...a, draft: '9.9' }, b], ([a, b]) => [a, { ...b, draft: '1.1' }]])
    assert.equal((await post(url, 1, filled(html, { findings }))).status, 409);
  for (const change of [f => f.delete('finding_draft'), f => f.append('finding_draft', ''), f => f.set('labels', '{}')]) {
    const form = filled(html);
    change(form);
    assert.equal((await post(url, 1, form)).status, 409);
  }
  assert.equal(rows(1).length, 1);
  // Dropping or swapping the numbers does not turn the sheet's findings into the owner's.
  assert.equal((await post(url, 1, filled(html, { findings: ([a, b]) => [{ ...b, draft: '' }, { ...a, draft: '1.2' }] }))).status, 200);
  const { labels } = rows(1)[1];
  assert.deepEqual([labels.findings.map(f => f.sheet), labels.findings.map(f => f.match), labels.removed], [['1.2', '1.1'], [KEPT, MATCHED], []]);
});

test('each edited part of a finding is the only one relabelled', () => {
  const sheet = { sheet: '1.1', kind: 'finding', note: 'Words', link: 'l', owner: 'o', passage: 'p', support: 'supported', basis: { support: 'S', credit: 'C' } };
  const draft = { answers: {}, findings: [sheet] }, { sheet: id, basis, ...same } = sheet;
  const from = { sheet: id, note: UNSTATED, match: basis.credit, support: basis.support, link: UNSTATED };
  const label = (change, pointer = '1.1') => sheetLabels(draft, { answers: {}, findings: [{ ...same, ...change }] }, [pointer]).findings[0];
  assert.deepEqual(label({ other: '', mark: '' }), from);
  for (const [change, part] of [[{ note: 'Other' }, 'note'], [{ owner: '' }, 'match'], [{ passage: 'q' }, 'match'], [{ support: 'unsupported' }, 'support'],
    [{ link: '' }, 'link'], [{ kind: 'conflict' }, 'kind'], [{ other: 'x' }, 'other'], [{ mark: 'm' }, 'mark']])
    assert.deepEqual(label(change), { ...from, [part]: CHANGED }, part);
  assert.deepEqual(label({ note: 'Other' }, ''), { sheet: null, finding: 'added by you in the panel' });
});

test('a save from another version of the sheet stops the panel and the check', async t => {
  const { start, stop, files, discover } = await setup(t), { url } = await start();
  assert.equal((await post(url, 1, filled(await get(url, 1), { stage: 'provisional' }))).status, 200);
  await stop();
  const before = readFileSync(files.sheet, 'utf8');
  writeFileSync(files.sheet, before.replace('Invented doubt', 'Another doubt'));
  assert.throws(() => openPhase2(discover, files), /^Error: A judgment was saved from another version of the sheet\. Restore that version and correct the answer in the panel\. Nothing was changed\.$/);
  writeFileSync(files.sheet, before);
  openPhase2(discover, files).close();
});

test('the panel itself refuses a pair without a draft or saved from another sheet', async t => {
  let change = sheet => sheet;
  const { start, stop } = await setup(t, sheet => change(sheet));
  let { url } = await start();
  assert.equal((await post(url, 1, filled(await get(url, 1), { stage: 'provisional' }))).status, 200);
  for (change of [sheet => ({ ...sheet, digest: 'other' }), sheet => ({ ...sheet, drafts: new Map() })]) {
    await stop();
    ({ url } = await start());
    assert.equal((await fetch(url + '/1')).status, 403);
  }
  // Without a draft the reveal is refused too, so nothing can be revealed that could not be judged.
  assert.equal((await fetch(url + '/2')).status, 200);
  await assert.rejects(decide(url, 2, 1), /Comparison unavailable/);
});
