import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { canonicalJson } from '../e1/canonical.mjs';
import { ZERO, sha256, verifyChain } from '../e1/run-log.mjs';
import { checkLog } from '../scripts/e1-replay.mjs';
import { batchRows } from '../scripts/e1-watch-table.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
function altered(t, file, change) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-replay-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pin = 'batch.json';
  copyFileSync(join(fixtures, pin), join(dir, pin));
  const events = verifyChain(readFileSync(join(fixtures, file), 'utf8')).events;
  change(events, dir);
  let prev = ZERO;
  const lines = events.map((event, seq) => {
    const line = canonicalJson({ ...event, seq, prev });
    prev = sha256(line);
    return line;
  });
  const path = join(dir, file);
  writeFileSync(path, lines.join('\n') + '\n');
  return path;
}

test('fixed-clock fixture bytes reproduce twice including the approval, operation and final close', async () => {
  const path = join(fixtures, 'proposed.jsonl'), bytes = readFileSync(path);
  const { events, head } = verifyChain(bytes.toString());
  for (const type of ['call_outcome', 'op_outcome', 'watch_window', 'closed']) assert.ok(events.some(e => e.type === type), type);
  for (let i = 0; i < 2; i++) assert.deepEqual(await checkLog(path, { fixedTime: true }), { status: 'reproduced', head });
  assert.deepEqual(readFileSync(path), bytes);
});

test('a nudge and no_action reproduce, and a second request with a valid chain but the wrong hash fails there', async t => {
  const file = 'no-action.jsonl', path = join(fixtures, file);
  assert.equal((await checkLog(path, { fixedTime: true })).status, 'reproduced');
  const changed = altered(t, file, events => { events.findLast(e => e.type === 'send_intent').request_sha256 = ZERO; });
  await assert.rejects(checkLog(changed), /replay_mismatch: .*turn 2 seq 5 send_intent.request_sha256/);
});

test('archived wall-time observations reproduce the chain, while the fixed-clock fixture detects the changed bytes', async t => {
  const changed = altered(t, 'proposed.jsonl', events => {
    for (const e of events) if (e.type === 'send_attempt') e.started_at = '2026-12-07T00:00:00.000Z';
  });
  // The approval nonce binds the old head. Editing a time and merely re-chaining the file leaves a stale approval.
  await assert.rejects(checkLog(changed, { fixedTime: true }), /send_attempt.started_at/);
  await assert.rejects(checkLog(changed), /decision.approval/);
  const archived = altered(t, 'no-action.jsonl', events => {
    for (const e of events) if (e.type === 'send_attempt') e.started_at = '2026-12-07T00:00:00.000Z';
  });
  assert.equal((await checkLog(archived)).status, 'reproduced');
});

test('a re-chained false tool result fails at the result even if the final status still says proposed', async t => {
  const changed = altered(t, 'proposed.jsonl', events => {
    const e = events.find(e => e.type === 'call_outcome');
    e.result += ' ';
    e.result_sha256 = sha256(e.result);
  });
  await assert.rejects(checkLog(changed), /turn 1 seq \d+ call_outcome.result/);
  const dir = dirname(changed), excluded = [];
  copyFileSync(join(fixtures, 'no-action.jsonl'), join(dir, 'no-action.jsonl'));
  const rows = await batchRows(dir, { onExcluded: message => excluded.push(message) });
  assert.deepEqual(rows.map(r => r.run), ['no-action']);
  assert.equal(excluded.length, 1);
  assert.match(excluded[0], /replay_mismatch: .*call_outcome.result_sha256/);
});

test('an inserted or missing nudge cannot disappear from a replay', async t => {
  for (const insert of [true, false]) {
    const changed = altered(t, 'no-action.jsonl', events => {
      const at = events.findIndex(e => e.type === 'nudge');
      if (insert) events.splice(at, 0, events[at]);
      else events.splice(at, 1);
      for (const e of events) if (e.intent > at) e.intent += insert ? 1 : -1;
    });
    await assert.rejects(checkLog(changed), /replay_mismatch: .*\.type/);
  }
});

test('a changed harness reports the first differing turn, but a wrong recorded world still fails', async t => {
  for (const wrong of [false, true]) {
    const changed = altered(t, 'proposed.jsonl', (events, dir) => {
      const pin = join(dir, 'batch.json'), batch = JSON.parse(readFileSync(pin));
      batch.harness_version = events[0].harness_version = ZERO;
      writeFileSync(pin, JSON.stringify(batch));
      events[1].request_sha256 = ZERO;
      if (wrong) events.find(e => e.type === 'call_intent').state = ZERO;
    });
    if (wrong) await assert.rejects(checkLog(changed), /replay_mismatch: .*call_intent.state/);
    else {
      const result = await checkLog(changed);
      assert.equal(result.status, 'harness_changed');
      assert.match(result.detail, /turn 1 seq 1 send_intent.request_sha256/);
    }
  }
});

test('a send whose attempt timed out after its 200 headers is unreproducible, not a mismatch', async t => {
  const changed = altered(t, 'no-action.jsonl', events => { events.find(e => e.type === 'send_attempt').error = 'request_timeout'; });
  assert.equal((await checkLog(changed)).status, 'unreproducible');
});
