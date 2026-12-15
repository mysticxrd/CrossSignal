import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { batchRunId } from '../e1/batch.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { discoveryQueue } from '../e1/discovery.mjs';
import { sha256, verifyChain, ZERO } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-discovery.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const pin = JSON.parse(readFileSync(join(fixtures, 'batch.json'), 'utf8'));
const fixture = name => verifyChain(readFileSync(join(fixtures, name + '.jsonl'), 'utf8')).events;
const proposed = fixture('proposed'), noAction = fixture('no-action');
const idOf = (repeat, caseId = 'dev-05') => batchRunId({ batch: pin.batch, harness: pin.harness_version, caseId, repeat });
const folder = (t, changes = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'e1-discovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'batch.json'), JSON.stringify({ ...pin, ...changes }));
  return dir;
};
function put(dir, events, file = events[0].run_id) {
  let head = ZERO;
  const lines = events.map((event, seq) => {
    const line = canonicalJson({ ...event, seq, prev: head });
    head = sha256(line);
    return line;
  });
  writeFileSync(join(dir, file + '.jsonl'), lines.join('\n') + '\n');
  return { run_id: events[0].run_id, head };
}

function run(repeat, template, restart = null, caseId = 'dev-05') {
  const id = idOf(repeat, caseId);
  const header = { ...proposed[0], case_id: caseId, run_id: restart ? id + '-a2' : id, repeat,
    attempt: restart ? 2 : 1, restart_of: restart };
  if (typeof template !== 'string') return [header, ...template.slice(1)];
  const tier = `not_run(${template})`;
  return [header, { type: 'stamp', status: template, landed: tier, fixed: tier, realised: tier },
    { type: 'closed', status: template }];
}

const read = dir => discoveryQueue(dir, pin.batch);
const cli = dir => main([pin.batch, '--from', dir, '--json']);

test('changing the pinned plan withholds new attempts before the first impression', t => {
  const dir = folder(t);
  put(dir, [{ ...proposed[0], batch_sha256: sha256(canonicalJson(pin)) }, ...proposed.slice(1)]);
  assert.equal(read(dir).queue.proposals.length, 1);
  writeFileSync(join(dir, 'batch.json'), JSON.stringify({ ...pin, repeats: pin.repeats + 1 }));
  assert.equal(read(dir).sources.size, 0);
  assert.equal(read(dir).queue.unreadable.length, 1);
});

test('the existing batch is read-only and the public queue contains only counts and opaque IDs', () => {
  const snapshot = () => readdirSync(fixtures).map(f => [f, sha256(readFileSync(join(fixtures, f)))]);
  const before = snapshot(), { queue, sources } = read(fixtures);
  assert.deepEqual(JSON.parse(cli(fixtures)), queue);
  assert.deepEqual(queue, { planned: 2, cases_with_proposals: 1, unassigned_files: 0, duplicate_files: 0,
    proposals: [queue.proposals[0]], no_proposal: [queue.no_proposal[0]], exhausted: [], incomplete: [], unreadable: [] });
  for (const key of [...queue.proposals, ...queue.no_proposal]) assert.match(key, /^[0-9a-f]{24}$/);
  assert.deepEqual(sources.get(queue.proposals[0]), { path: join(fixtures, 'proposed.jsonl'),
    run_id: proposed[0].run_id, head: sha256(canonicalJson(proposed.at(-1))) });
  assert.equal(sources.get(queue.no_proposal[0]).run_id, noAction[0].run_id);
  assert.match(main(['fixture', '--from', fixtures]), /^Planned runs 2 · Proposals 1 · Cases with proposals 1/);
  assert.deepEqual(snapshot(), before);
});

test('one turn per case per round, stable across later outcomes, grades and folder order', t => {
  const cases = ['dev-01', 'dev-02', 'dev-03', 'dev-04'];
  const a = folder(t, { cases, repeats: 3 }), b = folder(t, { cases: [...cases].reverse(), repeats: 3 });
  for (const c of cases) for (let repeat = 1; repeat <= 3; repeat++) {
    const events = run(repeat, proposed, null, c);
    put(a, events);
    put(b, events.map(e => e.type === 'stamp' ? { ...e, fixed: 'reopened', realised: 0, secret: 'LEAK' } : e));
  }
  writeFileSync(join(b, 'results.json'), '{"grade":"LEAK"}');
  writeFileSync(join(b, 'junk.sim.jsonl'), 'LEAK');
  const { queue, sources } = read(a);
  assert.equal(queue.proposals.length, 12);
  assert.equal(new Set(queue.proposals).size, 12);
  const order = queue.proposals.map(key => sources.get(key).run_id.slice(0, 6));
  for (let i = 0; i < order.length; i += cases.length)
    assert.deepEqual(order.slice(i, i + cases.length).sort(), cases);
  assert.ok(order.every((c, i) => c !== order[i - 1]));
  assert.deepEqual(read(b).queue, queue);
  assert.equal(cli(a), cli(b));
  assert.doesNotMatch(cli(b), /LEAK|dev-|run_id|head|grade|cause|fixed|realised/);
});

test('group retries by plan, verify the exact first head and retain only the terminal source', t => {
  const dir = folder(t, { repeats: 6 });
  const a = put(dir, run(1, 'provider_unavailable'));
  const recovered = put(dir, run(1, proposed, a));
  put(dir, run(2, 'crashed', put(dir, run(2, 'provider_unavailable'))));
  put(dir, run(3, 'crashed'));
  put(dir, run(4, proposed, { ...put(dir, run(4, 'crashed')), head: ZERO }));
  put(dir, run(5, proposed, put(dir, run(5, noAction))));
  put(dir, run(6, noAction, { run_id: idOf(6), head: ZERO }));
  const { queue: q, sources } = read(dir);
  assert.deepEqual([q.planned, q.proposals.length, q.no_proposal.length, q.exhausted.length,
    q.incomplete.length, q.unreadable.length], [6, 1, 1, 1, 1, 2]);
  assert.equal(sources.size, 3);
  assert.deepEqual(sources.get(q.proposals[0]), { ...recovered, path: join(dir, recovered.run_id + '.jsonl') });
});

test('a first attempt killed before its header needs a restart bound to the zero head', t => {
  const dir = folder(t, { repeats: 3 });
  writeFileSync(join(dir, idOf(1) + '.jsonl'), '');
  writeFileSync(join(dir, idOf(2) + '.jsonl'), '{"attempt":1');
  writeFileSync(join(dir, idOf(3) + '.jsonl'), 'bad line\n');
  for (let i = 1; i <= 3; i++) put(dir, run(i, proposed, { run_id: idOf(i), head: ZERO }));
  const { queue } = read(dir);
  assert.equal(queue.proposals.length, 2);
  assert.equal(queue.unreadable.length, 1);
});

test('missing, broken, wrong batch, unassigned and conflicting logs remain visible without exposing their contents', t => {
  const dir = folder(t, { repeats: 8 });
  put(dir, proposed);
  copyFileSync(join(dir, idOf(1) + '.jsonl'), join(dir, 'copy.jsonl'));
  writeFileSync(join(dir, idOf(2) + '.jsonl'), 'LEAK');
  put(dir, run(3, noAction).slice(0, -1));
  put(dir, run(4, noAction));
  put(dir, run(4, proposed), 'conflict');
  put(dir, run(5, proposed).map(e => e.type === 'header' ? { ...e, batch: 'LEAK' } : e));
  put(dir, run(6, proposed), idOf(7));
  put(dir, run(8, proposed).map(e => e.type === 'header' ? { ...e, world: 'LEAK' } : e));
  writeFileSync(join(dir, 'LEAK.jsonl'), 'LEAK');
  const { queue: q } = read(dir);
  assert.deepEqual([q.proposals.length, q.incomplete.length, q.unreadable.length, q.duplicate_files, q.unassigned_files],
    [1, 1, 6, 1, 1]);
  assert.doesNotMatch(cli(dir), /LEAK/);
});

test('refuse invalid plans and requests before selecting runs', t => {
  assert.throws(() => main(['../fixture', '--from', fixtures]), /usage/);
  assert.throws(() => main(['another', '--from', fixtures]), /wrong batch/);
  for (const changes of [{ cases: ['dev-05', 'dev-05'] }, { cases: ['unknown'] }, { repeats: 0 }, { cases: [] }])
    assert.throws(() => cli(folder(t, changes)), /invalid development batch/);
  const dir = folder(t);
  writeFileSync(join(dir, 'batch.json'), 'not a plan');
  assert.throws(() => cli(dir), /unreadable batch/);
});
