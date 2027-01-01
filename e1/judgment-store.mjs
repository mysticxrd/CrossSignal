import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { binding } from './discovery-notes.mjs';
import { readJudgment } from './owner-judgment.mjs';

// The owner's judgments, in a file of their own. The independent reviews live in another file that this never opens.
// A form carries the token for its exact run, log head and revision, so a retry is recognised even after a restart.
export const judgmentBinding = (source, revision, scope) =>
  binding(source, scope ? ['comparison', scope, revision] : `judgment:${revision}`);

// A saved row is never changed, removed or replaced. INSERT needs its own check: INSERT OR REPLACE runs no DELETE trigger.
const keep = (change, when = '', table = 'judgments_v1', name = 'keep_on') => `CREATE TRIGGER IF NOT EXISTS ${name}_${change} BEFORE ${change} ON ${table} ${when}
        BEGIN SELECT RAISE(ABORT, 'Judgments are only added to'); END;`;

export function openJudgments(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    // Checked before the first write: given the wrong path, nothing is added to a file of independent reviews.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT IN ('judgments_v1','reveals_v1','outcomes_v1')").get())
      throw Error('Not a judgment file');
    db.exec(`PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS judgments_v1 (
        run_id TEXT, head TEXT, revision INTEGER, stage TEXT NOT NULL CHECK(stage IN ('provisional', 'final', 'correction')),
        data TEXT NOT NULL, saved_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(run_id, head, revision)) STRICT, WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS reveals_v1 (
        run_id TEXT, head TEXT, revision INTEGER NOT NULL, opinions TEXT NOT NULL, shown_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(run_id, head), FOREIGN KEY(run_id, head, revision) REFERENCES judgments_v1) STRICT, WITHOUT ROWID;
      CREATE TRIGGER IF NOT EXISTS keep_reveal BEFORE INSERT ON reveals_v1
        WHEN EXISTS (SELECT 1 FROM reveals_v1 WHERE run_id=NEW.run_id AND head=NEW.head)
        BEGIN SELECT RAISE(ABORT, 'Already revealed'); END;
      CREATE TRIGGER IF NOT EXISTS no_edit_reveal BEFORE UPDATE ON reveals_v1
        BEGIN SELECT RAISE(ABORT, 'Cannot edit reveal'); END;
      CREATE TRIGGER IF NOT EXISTS no_delete_reveal BEFORE DELETE ON reveals_v1
        BEGIN SELECT RAISE(ABORT, 'Cannot delete reveal'); END;
      ${keep('UPDATE')}
      ${keep('DELETE')}
      ${keep('INSERT', `WHEN EXISTS (SELECT 1 FROM judgments_v1
        WHERE run_id=NEW.run_id AND head=NEW.head AND revision=NEW.revision)`)}
      CREATE TABLE IF NOT EXISTS outcomes_v1 (
        id INTEGER PRIMARY KEY, digest TEXT UNIQUE NOT NULL, revisions TEXT NOT NULL, opened_at TEXT DEFAULT CURRENT_TIMESTAMP) STRICT;
      ${['UPDATE', 'DELETE'].map(change => keep(change, '', 'outcomes_v1', 'keep_outcomes')).join('\n')}
      ${keep('INSERT', 'WHEN EXISTS (SELECT 1 FROM outcomes_v1 WHERE id=NEW.id OR digest=NEW.digest)', 'outcomes_v1', 'keep_outcomes')}`);
    const select = db.prepare('SELECT stage, data, saved_at FROM judgments_v1 WHERE run_id=? AND head=? ORDER BY revision');
    const insert = db.prepare('INSERT INTO judgments_v1(run_id,head,revision,stage,data) VALUES(?,?,?,?,?)');
    const shown = db.prepare('SELECT revision, opinions, shown_at FROM reveals_v1 WHERE run_id=? AND head=?');
    const record = db.prepare('INSERT INTO reveals_v1(run_id,head,revision,opinions) VALUES(?,?,?,?)');
    const reveal = s => shown.get(s.run_id, s.head);
    const rows = s => select.all(s.run_id, s.head);
    const history = source => rows(source).map(({ data, ...row }) => ({ ...row, judgment: JSON.parse(data) }));

    // Recorded before outcomes are shown. The first opening marks which judgments were made without them.
    const openings = db.prepare('SELECT digest, revisions, opened_at FROM outcomes_v1 ORDER BY id');
    function openOutcomes(digest, revisions) {
      if (!openings.all().some(row => row.digest === digest))
        db.prepare('INSERT INTO outcomes_v1(digest,revisions) VALUES(?,?)').run(digest, JSON.stringify(revisions));
      const [first] = openings.all();
      return { opened_at: first.opened_at, revisions: new Map(JSON.parse(first.revisions)) };
    }

    // Reveal saves a provisional judgment, always an empty one when a comparison is in scope. A final judgment after
    // another final is a correction. `label` says who decided each part of a judgment filled in from a sheet. Labels sit
    // beside the findings, because the report compares whole findings to see which ones changed.
    function save(source, questions, form, targets, opinions, sources, scope, label) {
      const about = ['stage', 'revision', 'binding'];
      if (about.some(name => form.getAll(name).length !== 1)) throw Error('Stale form');
      const revealing = form.get('stage') === 'reveal';
      if (revealing && !opinions) throw Error('Reveal unavailable');
      const deferred = form.get('stage') === 'defer';
      const stage = revealing || deferred ? 'provisional' : form.get('stage'), revision = Number(form.get('revision'));
      if (!['provisional', 'final'].includes(stage)) throw Error('Unknown stage');
      if (form.get('revision') !== String(revision) || !Number.isSafeInteger(revision) || revision < 0
          || form.get('binding') !== judgmentBinding(source, revision, scope)) throw Error('Stale form');
      const answers = new URLSearchParams(form);
      for (const name of about) answers.delete(name);
      if (revealing && scope && answers.size) throw Error('Answers with reveal');
      const { judgment, missing } = readJudgment(questions, answers, targets, sources);
      if (deferred) judgment.deferred = true;
      if (label && !revealing) judgment.labels = label(judgment);
      const data = JSON.stringify(judgment);
      if (stage === 'final' && missing.length) throw Object.assign(Error('Incomplete judgment'), { missing });
      const same = row => row?.data === data && (row.stage === 'provisional') === (stage === 'provisional');

      // Reading and adding are one step, so a save from another window cannot land between them.
      db.exec('BEGIN IMMEDIATE');
      try {
        const saved = rows(source), last = saved.at(-1), finished = Boolean(last) && last.stage !== 'provisional';
        if (revision > saved.length) throw Error('Stale form');
        if (revision < saved.length) {
          if (!same(saved[revision])) throw Error('Conflicting revision');
        } else if (finished && stage === 'provisional') throw Error('Judgment already final');
        else if (!same(last)) insert.run(source.run_id, source.head, revision, finished ? 'correction' : stage, data);
        if (revealing) {
          // An old matching save is a safe retry, but must never initiate a first reveal.
          const prior = reveal(source);
          const index = revision < saved.length || !same(last) ? revision : revision - 1;
          if (prior) {
            if (prior.revision !== index || prior.opinions !== opinions) throw Error('Conflicting revision');
          } else {
            if (revision !== saved.length) throw Error('Conflicting revision');
            record.run(source.run_id, source.head, index, opinions);
          }
        }
        db.exec('COMMIT');
      } catch (error) {
        // A full disk makes SQLite roll back by itself. Failing to do it twice must not hide the reason.
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        throw error;
      }
    }
    return { history, save, reveal, openOutcomes, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
