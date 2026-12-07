// Ticket 20b: a batch killed mid-run and started again runs only what the kill left unfinished, and its run logs
// account for every ledger row. The batch is the stub provider on the real price card (tests/helpers/e1-batch-case.mjs
// stubBatch), so each send reserves and settles a non-zero cost; the kill is a real SIGKILL (killedWhen).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { CONCURRENCY_LIMIT } from '../e1/batch.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { restartId } from '../e1/run.mjs';
import { verifyChain } from '../e1/run-log.mjs';
import { devCases, stubBatch } from './helpers/e1-batch-case.mjs';
import { killedWhen } from './helpers/e1-exec-case.mjs';

const CRASH = fileURLToPath(new URL('./helpers/e1-batch-crash.mjs', import.meta.url));
const COUNT = 2;
const CASES = devCases(COUNT, { acting: true });

function place(t) {
  const root = mkdtempSync(join(tmpdir(), 'e1-batch-rerun-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { dir: join(root, 'runlogs'), lockPath: join(root, 'batch.lock.sqlite'), ledger: join(root, 'ledger.sqlite') };
}
const folder = at => join(at.dir, 'b1');
// Every run log in the batch, by its file name's run id: its whole lines (a torn tail is the crash closer's to cut).
function logs(at) {
  const out = {};
  for (const f of readdirSync(folder(at)).filter(name => name.endsWith('.jsonl') && !name.endsWith('.sim.jsonl'))) {
    const text = readFileSync(join(folder(at), f), 'utf8');
    out[f.slice(0, -'.jsonl'.length)] = verifyChain(text.slice(0, text.lastIndexOf('\n') + 1)).events;
  }
  return out;
}
const closed = events => events.at(-1)?.type === 'closed';
const ledgerRows = at => {
  const db = new DatabaseSync(at.ledger);
  try { return db.prepare('SELECT run, attempt, reserved, accounted FROM sends ORDER BY run, attempt').all().map(r => ({ ...r })); } finally { db.close(); }
};
const claimed = at => {
  const db = new DatabaseSync(at.ledger);
  try { return db.prepare('SELECT id FROM runs ORDER BY id').all().map(r => r.id); } finally { db.close(); }
};

// Batch run-log settlements equal the ledger's: each ledger row (run, send x 10 + attempt) is one `send_attempt` line
// of that run's log, with the same reservation and settlement, or an attempt of a send whose intent the `closed` line
// names as dangling, still held at its full reservation; and every `send_attempt` line has its row. Returns the total
// settled, so a caller can see the comparison was not of zeros.
function settlementsMatch(at) {
  const byRun = logs(at), rows = ledgerRows(at);
  let settled = 0, matched = 0;
  for (const row of rows) {
    const events = byRun[row.run];
    assert.ok(events, `ledger run ${row.run} has a run log`);
    const intent = events.find(e => e.type === 'send_intent' && e.send === Math.floor(row.attempt / 10));
    assert.ok(intent, `ledger row ${row.run}/${row.attempt} has its send_intent`);
    const line = events.find(e => e.type === 'send_attempt' && e.intent === intent.seq && e.attempt === row.attempt % 10);
    if (line) {
      assert.deepEqual([row.reserved, row.accounted], [line.reserved_micros, line.settled_micros ?? null], `${row.run}/${row.attempt}`);
      settled += row.accounted ?? 0;
      matched += 1;
    } else {
      assert.ok(events.at(-1).dangling?.includes(intent.seq), `${row.run}/${row.attempt}: no send_attempt, so its intent is dangling`);
      assert.equal(row.accounted, null, 'a dangling send keeps its whole reservation');
    }
  }
  const lines = Object.values(byRun).flat().filter(e => e.type === 'send_attempt').length;
  assert.equal(matched, lines, 'every send_attempt line has its ledger row');
  return settled;
}

// Kills a stub batch at `mode` n, reads what the kill left, starts the batch again and checks it ran exactly that.
// Runs go up to the concurrency limit at a time (ticket 20c), so the kill leaves every run then in flight open.
async function killThenRerun(t, mode, nth) {
  const at = place(t);
  await killedWhen(CRASH, [at.dir, at.lockPath, at.ledger, String(COUNT), mode, String(nth)]);
  const before = logs(at), plan = Object.keys(before).length;
  const unfinished = Object.entries(before).filter(([, events]) => !closed(events)).map(([id]) => id);
  assert.ok(unfinished.length >= 1 && unfinished.length <= CONCURRENCY_LIMIT, `the kill left the runs in flight open (${Object.keys(before)})`);
  const out = await stubBatch({ cases: CASES, ...at });
  const after = logs(at);
  // Runs started: each open one's restart, and every planned run the kill left with no log.
  const neverLogged = out.filter(r => !before[r.run_id]).map(r => r.run_id);
  assert.deepEqual(out.filter(r => r.ran).map(r => r.run_id).sort(), [...unfinished, ...neverLogged].sort());
  assert.equal(neverLogged.length, out.length - plan);
  // The closed runs were left byte for byte as they were: same events, no second claim.
  for (const [id, events] of Object.entries(before)) if (!unfinished.includes(id)) assert.deepEqual(after[id], events);
  // Each open run was closed crashed and restarted once, from its closed head; nothing resumed it.
  const killed = unfinished.map(id => after[id]);
  for (const id of unfinished) {
    const events = after[id], restart = after[restartId(id)];
    assert.deepEqual([events.at(-1).type, events.at(-1).status], ['closed', 'crashed']);
    assert.equal(events.some(e => e.type === 'resume'), false);
    assert.deepEqual(restart[0].restart_of, { run_id: id, head: verifyChain(readFileSync(join(folder(at), `${id}.jsonl`), 'utf8')).head });
    assert.ok(closed(restart));
  }
  for (const events of Object.values(after)) assert.ok(closed(events), 'every log is closed after the rerun');
  // Each run id is claimed once: the first start's, and this start's restart and new runs.
  assert.deepEqual(claimed(at), Object.keys(after).sort());
  assert.ok(settlementsMatch(at) > 0, 'the stub settled a non-zero spend');
  return { at, before, after, killed };
}

test('a batch killed at a send and run again starts only the runs it left unfinished', { timeout: 180_000 }, async t => {
  const { killed } = await killThenRerun(t, 'send', 3);
  // The run killed inside its send: its intent is on disk and dangling, its reservation held whole in the ledger.
  assert.ok(killed.some(events => canonicalJson(events.at(-1).dangling) === canonicalJson([events.find(e => e.type === 'send_intent')?.seq])));
});

test('a run killed after its approval is restarted, never resumed', { timeout: 180_000 }, async t => {
  const { killed } = await killThenRerun(t, 'write', 1);
  // The run whose write the kill came at: after its approval, and inside its execution.
  assert.ok(killed.some(events => {
    const decision = events.find(e => e.type === 'decision');
    return decision?.approved === true && events.some(e => e.type === 'op_intent' && e.seq > decision.seq);
  }));
});

test('a rerun after a finished batch changes nothing', { timeout: 180_000 }, async t => {
  const at = place(t);
  await stubBatch({ cases: CASES, ...at });
  const before = logs(at), rows = ledgerRows(at);
  assert.ok((await stubBatch({ cases: CASES, ...at })).every(r => !r.ran));
  assert.deepEqual([logs(at), ledgerRows(at)], [before, rows]);
  assert.equal(existsSync(join(folder(at), `${restartId(Object.keys(before)[0])}.jsonl`)), false);
});
