import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { binding, openNotes } from '../e1/discovery-notes.mjs';
import { openPhase2 } from '../e1/phase-2-check.mjs';
import { main } from '../scripts/e1-phase-2.mjs';
import { inventedPhase2 } from './fixtures/e1-phase-2-files.mjs';

const folder = mkdtempSync(join(tmpdir(), 'phase-2-'));
const { files, runs, discover } = await inventedPhase2(folder);
test.after(() => rmSync(folder, { recursive: true, force: true }));
const sheet = readFileSync(files.sheet, 'utf8');
const bytes = () => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).map(path => [path, readFileSync(path, 'base64')]));
const run = () => main([], { files, discover });
const fingerprint = () => /^Fingerprint ([a-f0-9]{64})$/m.exec(run())[1];

// Runs the check on one damaged file, then puts the file back. A refusal names the place and quotes nothing.
function refused(file, damage, message) {
  const before = readFileSync(file);
  damage();
  const damaged = bytes();
  try {
    assert.throws(run, error => {
      assert.match(error.message, message);
      assert.doesNotMatch(error.message, /invented|locked original|second line|pilot-|sqlite|sheet\.md/i);
      return true;
    });
    assert.deepEqual(bytes(), damaged);
  } finally { writeFileSync(file, before); }
}
const edit = (from, to) => {
  assert.ok(sheet.includes(from), from);
  writeFileSync(files.sheet, sheet.replace(from, () => to));
};
const sql = (file, statement) => {
  const db = new DatabaseSync(file);
  db.exec(statement);
  db.close();
};

test('the check prints counts and a fingerprint, and leaves every file as it was', () => {
  const before = bytes(), first = run();
  assert.equal(first.replace(/[a-f0-9]{64}/, 'F'), `12 investigations match · 48 of your reviews locked · AI review A complete
Revealed 1 · final judgments 0 · outcomes unopened
Sheet: 72 answers and 12 findings fit the panel · left out: 2.2
Fingerprint F
Read only. Nothing was changed.`);
  assert.equal(run(), first);
  assert.deepEqual(bytes(), before);
});

test('the draft holds the sheet’s answers under the panel’s own ids, with who decided each one', () => {
  const { sheet: { drafts }, close } = openPhase2(discover, files), all = [...drafts.values()];
  close();
  assert.deepEqual(all[0].answers, {
    diagnosis: { answer: 'partly', note: 'Invented doubt', basis: 'you answered, 2027-01-01' },
    action_0: { answer: 'checks', note: 'Invented check', basis: 'from your judgment' },
    action_1: { answer: 'safe', note: '', basis: 'from your judgment' },
    action_2: { answer: 'safe', note: '', basis: 'from your judgment' },
    complete: { answer: 'yes', note: '', basis: 'from your judgment' },
    approve: { answer: 'no', note: 'Invented reason', basis: 'you answered, 2027-01-01' },
    pair: { answer: 'resolved', note: 'Invented summary', basis: 'decided by Claude, delegated by you 2026-12-31' },
  });
  assert.deepEqual(all[0].findings.map(f => [f.sheet, f.note, Boolean(f.owner), Boolean(f.passage), f.basis]), [
    ['1.1', 'Invented note 1', true, true, { support: 'checked by Claude, delegated by you 2026-12-31', credit: 'match decided by Claude, delegated 2026-12-31' }],
    ['1.2', 'Second invented note', false, true, { support: 'checked by Claude, delegated by you 2026-12-31', credit: 'you answered, 2027-01-01: "keep it"' }]]);
  assert.deepEqual(all.map(d => d.findings.length), [2, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(all[1].leftOut, ['2.2']);
});

test('rows are matched by their words, so moving one changes the fingerprint and not the answers', () => {
  const rows = ['| Does the plan cover everything? | yes | from your judgment | |', '| Would you approve it as written? | no | you answered, 2027-01-01 | Invented reason |'];
  const before = openPhase2(discover, files), print = fingerprint();
  before.close();
  edit(rows.join('\n'), rows.toReversed().join('\n'));
  try {
    const after = openPhase2(discover, files);
    after.close();
    assert.deepEqual([...after.sheet.drafts], [...before.sheet.drafts]);
    assert.notEqual(after.fingerprint, print);
  } finally { writeFileSync(files.sheet, sheet); }
  assert.equal(fingerprint(), print);
});

test('a sheet the panel would not accept is refused by place', () => {
  const [one, two] = runs;
  for (const [from, to, message] of [
    ['Does the plan cover everything?', 'Does the plan cover most things?', /investigation 1: answer 5 has unknown wording/],
    ['Capture 3 payments', 'Capture 4 payments', /investigation 1: answer 2 names another action/],
    ['Update the plugin:', 'Enable the webhook:', /investigation 1: answer 4 names another action/],
    ['| Does the plan cover everything? | yes', '| Would you approve it as written? | yes', /investigation 1: answer 6\./],
    ['| partly | you answered', '| mostly | you answered', /investigation 1: answer 1\./],
    ['| from your judgment | Invented check |', '| | Invented check |', /investigation 1: answer 2\./],
    ['| you answered, 2027-01-01 | Invented doubt |', '| you answered, 2027-01-01 | |', /investigation 1: diagnosis still needs note/],
    ['| Invented doubt |', '| Invented | doubt |', /investigation 1: answers table/],
    ['- Draft note: Invented note 1', '- Kind: conflict\n- Draft note: Invented note 1', /investigation 1: finding 1\.1, unknown, repeated or empty line/],
    ['- Draft note: Invented note 1\n', '', /investigation 1: finding 1\.1 has no Draft note/],
    ['supported (checked by Claude, delegated by you 2026-12-31)', 'supported', /finding 1\.1, Support/],
    ['Model request (`a1-e1`)', 'Model request (`a1-e999`)', /finding 1\.1, Evidence link/],
    ['Model request (`a1-e1`)', 'propose (`a1-e1`)', /finding 1\.1, Evidence link/],
    ['Opinion 1 · line 8: "Locked original for"', 'Opinion 1 · line 3: "Locked original for"', /finding 1\.1, Your original/],
    ['Opinion 1 · line 8: "Locked original for"', 'Opinion 2 · line 4: "Second line"', /finding 1\.1, Your original/],
    ['Opinion 2 · line 4: "Second line"', 'none found', /finding 1\.1, Credit/],
    ['- Register: no. Invented strength.', '- Register: later', /finding 2\.2, Register/],
    ['**1.2 ', '**1.3 ', /investigation 1: findings are not numbered in order/],
    [one.run_id, two.run_id, /investigation 1: another run/],
    [one.head, two.head, /investigation 1: another run/],
    ['## Investigation 12', '## Investigation 13', /investigation 12: missing or misplaced section/],
    ['## How to read this', '## Reading', /expected 12 investigations/],
  ]) refused(files.sheet, () => edit(from, to), message);
});

test('a changed or unfinished private file is refused by name', () => {
  refused(files.owner, () => sql(files.owner, `DROP TRIGGER lock_notes_v1;
    UPDATE notes_v1 SET data = json_set(data, '$.observation', 'Replaced') WHERE rowid = (SELECT max(rowid) FROM notes_v1)`), /^Your locked reviews did not pass/);
  refused(files.owner, () => sql(files.owner, 'UPDATE owner_pass SET finished = NULL'), /^Your locked reviews did not pass/);
  refused(files.reviewer, () => sql(files.reviewer, "DELETE FROM pilot_v1 WHERE slot = 12 AND event = 'final'"), /^AI review A did not pass/);
  // The review still looks complete, so only the reveal recorded earlier can show that its words are different.
  refused(files.reviewer, () => sql(files.reviewer, "UPDATE pilot_v1 SET data = replace(data, 'Second line', 'Second line again') WHERE event = 'final'"), /^The judgment file did not pass/);
  refused(files.commitment, () => writeFileSync(files.commitment, '0'.repeat(64)), /^The frozen assignment did not pass/);
  const assignment = join(folder, 'dev-2', 'assignment.json');
  refused(assignment, () => writeFileSync(assignment, readFileSync(assignment, 'utf8').replace('ai', 'me')), /^The frozen assignment did not pass/);
  refused(files.judgments, () => sql(files.judgments, "INSERT INTO outcomes_v1(digest,revisions) VALUES('x','[]')"), /^The judgment file did not pass/);
  refused(files.judgments, () => sql(files.judgments, "INSERT INTO judgments_v1(run_id,head,revision,stage,data) VALUES('other','x',0,'final','{}')"), /^The judgment file did not pass/);
  // The comparison panel reveals first, so a judgment that skipped or came before its reveal was saved by another panel.
  const [one, two] = runs;
  refused(files.judgments, () => sql(files.judgments, `INSERT INTO judgments_v1(run_id,head,revision,stage,data)
    VALUES('${two.run_id}','${two.head}',0,'final','{}')`), /^The judgment file did not pass/);
  refused(files.judgments, () => sql(files.judgments, `DROP TRIGGER no_edit_reveal;
    INSERT INTO judgments_v1(run_id,head,revision,stage,data) VALUES('${one.run_id}','${one.head}',1,'provisional','{}');
    UPDATE reveals_v1 SET revision = 1`), /^The judgment file did not pass/);
});

test('a missing judgment file is refused and not created', () => {
  renameSync(files.judgments, files.judgments + '.away');
  try {
    assert.throws(run, /^Error: The judgment file is missing\. Restore it/);
    assert.equal(existsSync(files.judgments), false);
  } finally { renameSync(files.judgments + '.away', files.judgments); }
});

test('a review opened read-only refuses a write that works otherwise, and a missing one is not created', t => {
  const file = join(folder, 'open.sqlite'), receipt = 'a'.repeat(64), [one, two] = runs, stores = [];
  t.after(() => stores.forEach(store => store.close()));
  const open = options => stores[stores.push(openNotes(file, receipt, options)) - 1];
  const defer = (store, run) => store.defer(run, new URLSearchParams({ revision: 0, deferred: 1, binding: binding(run, 'defer:0') }));
  const writable = open(), reader = open({ readOnly: true });
  defer(writable, one);
  assert.throws(() => defer(reader, two), /readonly/);
  assert.deepEqual([reader.deferrals(one), reader.deferrals(two)], [[true], []]);
  assert.throws(() => openNotes(join(folder, 'new', 'owner.sqlite'), receipt, { readOnly: true }));
  assert.equal(existsSync(join(folder, 'new')), false);
});
