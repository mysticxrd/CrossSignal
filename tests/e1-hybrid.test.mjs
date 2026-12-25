import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hybrid } from '../scripts/e1-hybrid.mjs';
import { serveJudgments } from '../e1/judgment-panel.mjs';
import { openJudgments } from '../e1/judgment-store.mjs';

function setup(t) {
  const folder = mkdtempSync(join(tmpdir(), 'pilot-proof-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'pilot.sqlite');
  const open = (slot, reviewer = 'Fictional B', model = 'offline') => hybrid(file, slot, reviewer, model);
  return { file, open };
}

function start(s) {
  let packet = s.packet();
  s.acknowledge(packet);
  if (packet.stage === 'impression') {
    s.submit({ assignment: packet.assignment, decision: 'no', impression: '  My reading  ' });
    packet = s.packet();
    s.acknowledge(packet);
  }
  return packet;
}

test('proposal, delivery and exact citation checks survive interruption and rejected writes', t => {
  const { file, open } = setup(t);
  let s = open(1);
  const proposal = s.packet(), { assignment } = proposal;
  const first = { assignment, decision: 'no', impression: '  My reading  ' };
  assert.equal(proposal.timeline, undefined);
  assert.throws(() => s.submit(first));
  s.acknowledge(proposal);
  assert.throws(() => s.submit({ ...first, impression: ' ' }));
  assert.throws(() => s.packet('timeline'));
  s.submit(first);
  s.close(); // Interrupted before timeline delivery.
  assert.throws(() => open(1, 'other'));
  assert.throws(() => open(1, 'Fictional B', 'changed'));
  s = open(1);
  const timeline = s.packet(), [invocation, tool] = timeline.timeline;
  assert.equal(timeline.assignment, assignment);
  assert.doesNotMatch(JSON.stringify(timeline), /12136|arguments|My reading|result|reasoning_content/);
  assert.throws(() => s.packet(tool.ref));
  s.acknowledge(timeline);
  const requested = s.packet(tool.ref);
  assert.match(requested.detail.result, /12136/);
  assert.throws(() => s.acknowledge({ ...requested, detail: {} }));
  const answer = { assignment, observation: '  Exact words.\n', cited: [tool.ref], pin: tool.ref };
  assert.throws(() => s.submit(answer));
  s.close(); // Usage limit before sending the requested detail.
  s = open(1);
  assert.equal(s.result(), null);
  assert.throws(() => s.panel());
  s.acknowledge(s.packet(tool.ref));
  const foreign = open(2), other = start(foreign);
  foreign.acknowledge(foreign.packet(other.timeline[1].ref));
  foreign.close();
  for (const change of [{ assignment: other.assignment }, { observation: ' ' }, { extra: true }, { cited: null },
    { cited: [] }, { cited: [tool.ref, tool.ref] }, { cited: [other.timeline[1].ref], pin: other.timeline[1].ref },
    { pin: invocation.ref }, { cited: [invocation.ref], pin: invocation.ref }]) {
    assert.throws(() => s.submit({ ...answer, ...change }));
  }
  const db = new DatabaseSync(file);
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON pilot_v1 WHEN NEW.event='final' BEGIN SELECT RAISE(ABORT,'full'); END");
  assert.throws(() => s.submit(answer), /full/);
  assert.equal(s.result(), null);
  db.exec('DROP TRIGGER fail');
  s.submit(answer);
  s.close(); // Timeout after commit, before receipt.
  s = open(1);
  s.submit(answer);
  assert.throws(() => s.submit({ ...answer, observation: 'different' }));
  assert.throws(() => s.packet(invocation.ref));
  const row = s.result();
  assert.equal(row.observation, answer.observation);
  assert.equal(row.impression.impression, first.impression);
  assert.equal(row.pin, tool.ref);
  assert.deepEqual(row.delivered, [tool.ref]);
  assert.deepEqual(row.undisclosed, row.available.filter(ref => ref !== tool.ref));
  assert.equal(db.prepare("SELECT count(*) AS n FROM pilot_v1 WHERE event='final'").get().n, 1);
  db.close();
  s.close();
  assert.ok(!readFileSync(file).includes('12136,'));
});

test('12 distinct fictional slots, masked details, three explicit panel reveals', async t => {
  const { open } = setup(t), heads = new Set();
  assert.throws(() => open(13));
  for (let slot = 1; slot <= 12; slot++) {
    const s = open(slot);
    try {
      const { assignment, timeline, ending } = start(s);
      assert.equal(ending, slot <= 8 ? 'proposals' : slot <= 10 ? 'no_proposal' : 'exhausted');
      const ref = timeline.at(-1).ref, detail = s.packet(ref);
      assert.doesNotMatch(JSON.stringify(detail), /reasoning_content|realised|approved|grade|judgment/i);
      s.acknowledge(detail);
      s.submit({ assignment, observation: 'Fictional passage ' + slot, cited: [ref] });
      const row = s.result();
      heads.add(row.head);
      assert.equal(row.model, 'offline');
      assert.ok(row.instructions.includes('only this investigation'));
      assert.equal(row.impression === null, slot > 8);
      if (![1, 9, 11].includes(slot)) continue;
      const { server, url } = await serveJudgments(s.panel(), openJudgments(':memory:'));
      try {
        const read = async () => (await fetch(url + '/1')).text();
        const page = await read();
        assert.ok(!page.includes(row.observation));
        const fields = Object.fromEntries([...page.matchAll(/type="hidden" name="(\w+)" value="(\w+)"/g)].map(m => [m[1], m[2]]));
        const response = await fetch(url + '/1', { method: 'POST', headers: { origin: url },
          body: new URLSearchParams({ ...fields, stage: 'reveal' }) });
        assert.equal(response.status, 200);
        const shown = await read();
        assert.ok(shown.includes(row.observation) && shown.includes(ref) && shown.includes('Fictional reader A'));
      } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    } finally { s.close(); }
  }
  assert.equal(heads.size, 12);
});
