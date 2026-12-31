import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sha256 } from './run-log.mjs';

// One atomic insert per submission. The revision on the form identifies retries, even after a restart.
export const binding = ({ run_id, head }, revision) => sha256(JSON.stringify([run_id, head, revision]));

// Another reviewer's file is opened read-only, and only each run's latest stage is read: their words never leave it.
// Returns how many of the runs are not finished, or null when the file is missing or unreadable.
export function reviewsOpen(file, runs) {
  if (!existsSync(file)) return null;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const stage = db.prepare(`SELECT json_extract(data, '$.stage') AS stage FROM notes_v1
      WHERE run_id=? AND head=? ORDER BY revision DESC LIMIT 1`);
    return runs.filter(r => stage.get(r.run_id, r.head)?.stage !== 'trace').length;
  } catch { return null; } finally { db?.close(); }
}

// readOnly opens a finished review for comparison: SQLite itself then refuses every write, and a missing file is not created.
export function openNotes(file, receipt = null, { readOnly = false } = {}) {
  if (!readOnly) mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file, { readOnly });
  if (!readOnly) db.exec(`PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS notes_v1 (
      run_id TEXT, head TEXT, revision INTEGER, data TEXT NOT NULL, saved_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(run_id, head, revision)) STRICT;
    CREATE TABLE IF NOT EXISTS deferrals_v1 (
      run_id TEXT, head TEXT, revision INTEGER, deferred INTEGER NOT NULL, saved_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(run_id, head, revision)) STRICT`);
  const select = db.prepare('SELECT data FROM notes_v1 WHERE run_id=? AND head=? ORDER BY revision');
  const insert = db.prepare('INSERT INTO notes_v1(run_id,head,revision,data) VALUES(?,?,?,?)');
  const history = s => select.all(s.run_id, s.head).map(row => JSON.parse(row.data));
  // A deferral is a reading position, never a judgment: it holds no notes and never opens the trace.
  const marks = db.prepare('SELECT deferred FROM deferrals_v1 WHERE run_id=? AND head=? ORDER BY revision');
  const mark = db.prepare('INSERT INTO deferrals_v1(run_id,head,revision,deferred) VALUES(?,?,?,?)');
  const deferrals = s => marks.all(s.run_id, s.head).map(row => row.deferred === 1);
  function defer(source, form) {
    const rows = deferrals(source), revision = Number(form.get('revision')), value = form.get('deferred');
    if (form.get('revision') !== String(revision) || !Number.isSafeInteger(revision) || revision < 0 || revision > rows.length
        || form.get('binding') !== binding(source, `defer:${revision}`) || !['0', '1'].includes(value)) throw Error('Stale form');
    if (revision < rows.length) {
      if (rows[revision] !== (value === '1')) throw Error('Conflicting revision');
    } else if ((rows.at(-1) ?? false) !== (value === '1')) mark.run(source.run_id, source.head, revision, Number(value));
  }
  // pins: the exact events the verified trace offers. A pin outside it is refused, never guessed.
  function save(source, proposed, form, pins = new Set()) {
    const rows = history(source), revision = Number(form.get('revision'));
    if (form.get('revision') !== String(revision) || !Number.isSafeInteger(revision) || revision < 0 || revision > rows.length
        || form.get('binding') !== binding(source, revision)) throw Error('Stale form');
    const first = proposed && revision === 0;
    const row = { stage: first ? 'first' : 'trace' };
    const field = name => (form.get(name) ?? '').trim();
    if (proposed) {
      row.decision = field('decision');
      row.impression = field('impression');
      if (!['yes', 'no'].includes(row.decision) || !row.impression) throw Error('Incomplete decision');
    } else if (form.has('decision') || form.has('impression')) throw Error('No proposal');
    if (!first) {
      row.observation = field('observation');
      row.problem = field('problem');
      row.impact = field('impact');
      if (!row.observation) throw Error('Missing observation');
      const pin = field('pin');
      if (pin) {
        if (!pins.has(pin)) throw Error('Unknown pin');
        const [head, seq] = pin.split(':');
        row.pin = { head, seq: Number(seq) };
      }
    } else if (field('pin')) throw Error('No pin before the trace');
    const data = JSON.stringify(row);
    if (revision < rows.length) {
      if (JSON.stringify(rows[revision]) !== data) throw Error('Conflicting revision');
    } else if (JSON.stringify(rows.at(-1)) !== data) insert.run(source.run_id, source.head, revision, data);
    return first;
  }
  const notes = { history, save, deferrals, defer, close: () => db.close() };
  if (!receipt) return notes;
  try {
    if (!readOnly) db.exec(`CREATE TABLE IF NOT EXISTS owner_pass (
      id INTEGER PRIMARY KEY CHECK(id=1), receipt TEXT NOT NULL, finished TEXT) STRICT`);
    if (!readOnly) db.prepare(`INSERT OR IGNORE INTO owner_pass(id,receipt) SELECT 1,?
      WHERE NOT EXISTS (SELECT 1 FROM notes_v1) AND NOT EXISTS (SELECT 1 FROM deferrals_v1)`).run(receipt);
    const state = db.prepare('SELECT finished FROM owner_pass WHERE id=1 AND receipt=?');
    const finalized = runs => {
      const pass = state.get(receipt);
      if (!pass) throw Error('Owner review belongs to another commitment');
      if (runs && pass.finished !== null && pass.finished !== snapshot(runs)) throw Error('Changed finalized review');
      return pass.finished !== null;
    };
    finalized();
    // Protect against a stale page or another reader process racing the finish.
    if (!readOnly) for (const table of ['notes_v1', 'deferrals_v1']) db.exec(`
      CREATE TRIGGER IF NOT EXISTS lock_${table} BEFORE INSERT ON ${table}
      WHEN EXISTS (SELECT 1 FROM owner_pass WHERE finished IS NOT NULL)
      BEGIN SELECT RAISE(ABORT, 'Independent review finalized'); END`);

    function snapshot(runs) {
      const revisions = [];
      for (const run of runs) {
        const rows = history(run);
        if (rows.at(-1)?.stage !== 'trace' || (run.status === 'proposals' && rows[0].stage !== 'first')) return null;
        revisions.push([run.run_id, run.head, rows]);
      }
      return sha256(JSON.stringify([receipt, revisions]));
    }
    function finish(runs, token) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!token || snapshot(runs) !== token) throw Error('Incomplete or changed review');
        if (!finalized(runs)) db.prepare('UPDATE owner_pass SET finished=? WHERE id=1').run(token);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    return { ...notes, receipt, finalized, snapshot, finish };
  } catch (error) {
    db.close();
    throw error;
  }
}
