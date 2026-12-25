import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { binding } from './discovery-notes.mjs';
import { readJudgment } from './owner-judgment.mjs';

// The owner's judgments, in a file of their own. The independent reviews live in another file that this never opens.
// A form carries the token for its exact run, log head and revision, so a retry is recognised even after a restart.
export const judgmentBinding = (source, revision) => binding(source, `judgment:${revision}`);

// A saved row is never changed, removed or replaced. INSERT needs its own check: INSERT OR REPLACE runs no DELETE trigger.
const keep = (change, when = '') => `CREATE TRIGGER IF NOT EXISTS keep_on_${change} BEFORE ${change} ON judgments_v1 ${when}
        BEGIN SELECT RAISE(ABORT, 'Judgments are only added to'); END;`;

export function openJudgments(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    // Checked before the first write: given the wrong path, nothing is added to a file of independent reviews.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name <> 'judgments_v1'").get())
      throw Error('Not a judgment file');
    db.exec(`PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS judgments_v1 (
        run_id TEXT, head TEXT, revision INTEGER, stage TEXT NOT NULL CHECK(stage IN ('provisional', 'final', 'correction')),
        data TEXT NOT NULL, saved_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(run_id, head, revision)) STRICT, WITHOUT ROWID;
      ${keep('UPDATE')}
      ${keep('DELETE')}
      ${keep('INSERT', `WHEN EXISTS (SELECT 1 FROM judgments_v1
        WHERE run_id=NEW.run_id AND head=NEW.head AND revision=NEW.revision)`)}`);
    const select = db.prepare('SELECT stage, data, saved_at FROM judgments_v1 WHERE run_id=? AND head=? ORDER BY revision');
    const insert = db.prepare('INSERT INTO judgments_v1(run_id,head,revision,stage,data) VALUES(?,?,?,?,?)');
    const rows = s => select.all(s.run_id, s.head);
    const history = source => rows(source).map(({ data, ...row }) => ({ ...row, judgment: JSON.parse(data) }));

    // The form asks for 'provisional' or 'final'. A final judgment saved after another one is stored as a correction.
    function save(source, questions, form, targets) {
      const about = ['stage', 'revision', 'binding'];
      if (about.some(name => form.getAll(name).length !== 1)) throw Error('Stale form');
      const stage = form.get('stage'), revision = Number(form.get('revision'));
      if (!['provisional', 'final'].includes(stage)) throw Error('Unknown stage');
      if (form.get('revision') !== String(revision) || !Number.isSafeInteger(revision) || revision < 0
          || form.get('binding') !== judgmentBinding(source, revision)) throw Error('Stale form');
      const answers = new URLSearchParams(form);
      for (const name of about) answers.delete(name);
      const { judgment, missing } = readJudgment(questions, answers, targets), data = JSON.stringify(judgment);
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
        db.exec('COMMIT');
      } catch (error) {
        // A full disk makes SQLite roll back by itself. Failing to do it twice must not hide the reason.
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        throw error;
      }
    }
    return { history, save, close: () => db.close() };
  } catch (error) {
    db.close();
    throw error;
  }
}
