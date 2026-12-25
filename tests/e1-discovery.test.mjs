import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { batchRunId } from '../e1/batch.mjs';
import { canonicalJson } from '../e1/canonical.mjs';
import { discoveryQueue, reviewCohort } from '../e1/discovery.mjs';
import { sha256, verifyChain, ZERO } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-discovery.mjs';
import { main as overlap } from '../scripts/e1-review-overlap.mjs';
import { selectOverlap } from '../e1/review-overlap.mjs';
import { binding, openNotes } from '../e1/discovery-notes.mjs';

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

test('cohort check binds the plan and exact heads without exposing or modifying the recordings', t => {
  const dir = folder(t);
  const first = put(dir, run(1, 'crashed'));
  const last = put(dir, run(1, proposed, first));
  put(dir, run(2, noAction));
  const before = readdirSync(dir).map(f => [f, sha256(readFileSync(join(dir, f)))]);
  const { runs, digest } = reviewCohort(read(dir));
  assert.deepEqual(runs[0], { ...last, status: 'proposals', previous: first });
  const check = (...args) => main([pin.batch, '--from', dir, ...args]);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(check('--cohort-digest'), digest);
  assert.equal(check('--check-cohort', digest), digest);
  assert.throws(() => check('--check-cohort', ''), /usage/);
  assert.throws(() => check('--cohort-digest', '--review'), /usage/);
  assert.deepEqual(readdirSync(dir).map(f => [f, sha256(readFileSync(join(dir, f)))]), before);

  const changed = () => check('--check-cohort', digest);
  writeFileSync(join(dir, 'batch.json'), JSON.stringify({ ...pin, card: { ...pin.card, id: 'other' } }));
  assert.throws(changed, /does not match/);
  writeFileSync(join(dir, 'batch.json'), JSON.stringify(pin));
  const events = run(2, noAction);
  events[0].extra = 'changed';
  put(dir, events);
  assert.throws(changed, /does not match/);
  put(dir, run(1, 'provider_unavailable'));
  assert.throws(changed, /damaged/);
});

test('cohort identity ignores filenames but refuses missing, duplicate and unassigned recordings', t => {
  const dir = folder(t);
  const digest = () => main([pin.batch, '--from', dir, '--cohort-digest']);
  put(dir, proposed, 'a');
  assert.throws(digest, /Incomplete/);
  put(dir, noAction, 'b');
  assert.equal(digest(), main([pin.batch, '--from', fixtures, '--cohort-digest']));
  put(dir, proposed, 'copy');
  assert.throws(digest, /ambiguous/);
  writeFileSync(join(dir, 'copy.jsonl'), 'unknown');
  assert.throws(digest, /ambiguous/);
});

function fictionalBatch(t) {
  const batch = 'dev-2', cases = Array.from({ length: 16 }, (_, i) => 'dev-' + String(i + 1).padStart(2, '0'));
  const dir = folder(t, { batch, cases, repeats: 3 });
  function record(n, template, restart = null) {
    const caseId = cases[Math.floor(n / 3)], repeat = n % 3 + 1;
    const events = run(repeat, template, restart, caseId);
    const id = batchRunId({ batch, caseId, repeat, harness: pin.harness_version });
    Object.assign(events[0], { batch, run_id: restart ? id + '-a2' : id });
    const decision = events.find(e => e.type === 'decision');
    if (decision?.approval) {
      let prev = ZERO;
      for (const e of events.slice(0, decision.seq)) prev = sha256(canonicalJson({ ...e, prev }));
      events[decision.seq] = { ...decision, approval: { ...decision.approval, run_id: events[0].run_id, log_head: prev } };
    }
    return put(dir, events);
  }
  for (let n = 0; n < 42; n++) record(n, n < 33 ? proposed : noAction);
  for (let n = 42; n < 48; n++) record(n, 'crashed', record(n, 'provider_unavailable'));
  return { batch, dir, record };
}

test('fictional dev-2 plan requires the agreed distribution even with 48 valid terminal heads', t => {
  const { batch, dir, record } = fictionalBatch(t);
  const digest = () => main([batch, '--from', dir, '--cohort-digest']);
  assert.match(digest(), /^[a-f0-9]{64}$/);
  record(0, noAction);
  assert.throws(digest, /Unexpected dev-2/);
});

test('seeded matching reserves scarce cases and repeats only when the maximum is below twelve', () => {
  for (const count of [8, 12]) {
    const runs = [], cases = new Map();
    function add(status, i) {
      const run_id = status + i;
      cases.set(run_id, i);
      runs.push({ status, run_id, head: sha256(run_id) });
    }
    for (let i = 0; i < count; i++) add('proposals', i);
    for (let i = 0; i < 4; i++) add(i < 2 ? 'no_proposal' : 'exhausted', i);
    if (count === 12) assert.deepEqual(selectOverlap(runs, cases, '0').map(r => cases.get(r.run_id)),
      [10, 8, 6, 7, 4, 11, 5, 9, 0, 1, 3, 2]);
    for (let seed = 0; seed < 20; seed++) {
      const picks = selectOverlap(runs, cases, String(seed));
      assert.deepEqual(picks, selectOverlap([...runs].reverse(), cases, String(seed)));
      assert.equal(new Set(picks.map(r => r.run_id)).size, 12);
      assert.equal(new Set(picks.map(r => cases.get(r.run_id))).size, count);
    }
  }
});

test('private dev-2 freeze prints only a commitment, verifies exact membership and never rerolls', t => {
  const { dir, batch, record } = fictionalBatch(t);
  const root = join(dir, 'private'), call = (...args) => overlap(args, { folder: dir, root });
  const discovery = discoveryQueue(dir, batch), { runs, digest } = reviewCohort(discovery);
  const freeze = () => call('--freeze', digest);
  assert.throws(() => call('--freeze'), /usage/);
  assert.throws(() => call('--freeze', ZERO), /expected digest/);
  assert.throws(() => call('--verify', ZERO), /missing/);
  assert.equal(existsSync(root), false);
  const receipt = freeze();
  assert.match(receipt, /^[a-f0-9]{64}$/);
  const file = join(root, batch, 'assignment.json'), original = readFileSync(file, 'utf8');
  const { seed, overlap: { runs: chosen } } = JSON.parse(original);
  assert.equal(sha256(original), receipt);
  assert.deepEqual(chosen, selectOverlap(runs, discovery.caseByRun, seed));
  assert.notDeepEqual(selectOverlap(runs, discovery.caseByRun, '1'), selectOverlap(runs, discovery.caseByRun, ZERO));
  const statuses = chosen.map(c => runs.find(r => r.run_id === c.run_id && r.head === c.head).status);
  assert.deepEqual(['proposals', 'no_proposal', 'exhausted'].map(s => statuses.filter(x => x === s).length), [8, 2, 2]);
  assert.equal(new Set(chosen.map(r => discovery.caseByRun.get(r.run_id))).size, 12);
  assert.equal(freeze(), receipt);
  assert.equal(call('--verify', receipt), receipt);
  assert.throws(() => call('--verify', ZERO), /mismatched/);
  record(0, proposed.map(e => e.type === 'stamp' ? { ...e, extra: 1 } : e));
  const changed = reviewCohort(discoveryQueue(dir, batch)).digest;
  assert.notEqual(changed, digest);
  assert.throws(() => call('--freeze', changed), /mismatched/);
  assert.throws(() => call('--verify', receipt), /mismatched/);
  assert.equal(readFileSync(file, 'utf8'), original);
  record(0, proposed);
  const tampered = original.replace(chosen[0].head, ZERO);
  writeFileSync(file, tampered);
  assert.throws(freeze, /mismatched/);
  writeFileSync(join(root, batch, 'commitment'), sha256(tampered));
  assert.throws(freeze, /mismatched/);
  rmSync(file);
  assert.throws(freeze, /missing/);
  assert.equal(existsSync(file), false);
});

test('formal owner review verifies the freeze and locks exactly the saved pass across restarts', async t => {
  let app, db;
  const close = () => new Promise(resolve => { app.server.close(resolve); app.server.closeAllConnections(); });
  t.after(async () => { if (app) await close(); db?.close(); });
  const { batch, dir, record } = fictionalBatch(t);
  const root = join(dir, 'private'), file = join(root, batch, 'owner.sqlite');
  const open = (...args) => main([batch, '--from', dir, '--review', ...args], { assignmentDir: root, notesDir: dir });
  assert.throws(() => open(), /requires owner/);
  assert.throws(() => open('--commitment', ZERO), /missing/);
  const discovery = discoveryQueue(dir, batch), { digest, runs } = reviewCohort(discovery);
  const receipt = overlap(['--freeze', digest], { folder: dir, root });
  const start = () => open('--commitment', receipt);
  assert.throws(() => open('--commitment', ZERO), /mismatched/);
  assert.throws(() => open('--commitment', receipt, '--reviewer', 'ai'), /requires owner/);
  assert.equal(existsSync(file), false);
  app = await start();
  // The saves below block this process, server included. Past its 5 s keep-alive the server drops an idle socket that
  // fetch may still reuse, so every request opens its own.
  const headers = { Connection: 'close' };
  const get = path => fetch(app.url + path, { headers });
  const page = async path => {
    const res = await get(path);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.doesNotMatch(html, /Action grade|48-hour watch|Simulated decision|\/compare\/|assignment.json|Blind overlap/);
    assert.ok(!html.includes(receipt));
    return html;
  };
  const post = async (path, data) => (await fetch(app.url + path, { method: 'POST',
    headers: { ...headers, Origin: app.url }, body: new URLSearchParams(data) })).status;
  const first = discovery.sources.get(discovery.queue.proposals[0]);
  const form = (r, revision, data) => ({ revision, binding: binding(r, revision), ...data });
  const judgment = { decision: 'yes', impression: 'First view' };
  const impression = form(first, 0, judgment);
  assert.doesNotMatch(await page('/1'), /class="explorer"|data-finish/);
  assert.match(await page('/34'), /What did you observe/);
  assert.equal(await post('/1/defer', { revision: 0, binding: binding(first, 'defer:0'), deferred: 1 }), 200);
  assert.match(await page('/1'), /deferred, unresolved/);
  assert.equal(await post('/finish', { token: ZERO }), 409);
  const prior = readFileSync(join(root, batch, 'commitment'));
  writeFileSync(join(root, batch, 'commitment'), ZERO);
  assert.equal((await get('/1')).status, 409);
  assert.equal(await post('/1', impression), 409);
  writeFileSync(join(root, batch, 'commitment'), prior);
  assert.equal(await post('/1', impression), 200);
  assert.equal(await post('/1', impression), 200);
  assert.match(await page('/1'), /class="explorer"/);
  db = openNotes(file, receipt);
  for (const r of runs) {
    if (r.run_id === first.run_id) continue;
    const proposed = r.status === 'proposals';
    if (proposed) db.save(r, true, new URLSearchParams(form(r, 0, judgment)));
    db.save(r, proposed, new URLSearchParams(form(r, Number(proposed),
      { ...(proposed ? judgment : {}), observation: 'Reviewed' })));
  }
  assert.doesNotMatch(await page('/1'), /data-finish/);
  assert.equal(await post('/finish', { token: ZERO }), 409);
  const correction = revision => form(first, revision, { ...judgment, observation: 'Observation ' + revision });
  assert.equal(await post('/1', correction(1)), 200);
  const token = async () => /data-finish="([a-f0-9]{64})"/.exec(await page('/1'))[1];
  const stale = await token();
  assert.equal(await post('/1', correction(2)), 200);
  assert.equal(await post('/finish', { token: stale }), 409);
  const finish = { token: await token() };
  record(0, noAction);
  assert.equal(await post('/finish', finish), 409);
  record(0, proposed);
  assert.equal((await get('/compare/1')).status, 403);
  assert.equal(await post('/finish', finish), 200);
  assert.equal(await post('/finish', finish), 200);
  assert.throws(() => db.save(first, true, new URLSearchParams(correction(3))), /finalized/);
  await close();
  app = await start();
  const locked = await page('/1');
  assert.match(locked, /Independent review finalized/);
  assert.doesNotMatch(locked, /form class="notes"|data-finish|data-pin=|data-defer=/);
  assert.equal(await post('/1', correction(3)), 403);
  assert.equal(await post('/1/defer', {}), 403);
  assert.equal((await get('/compare/1')).status, 403);
  assert.equal(db.history(first).length, 3);
});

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

// The reader keeps its answer for bytes it has already judged. A copy of the folder has other paths, so reading it is
// always a first read: after any change the kept answer and a first read must agree.
test('a log changed between requests reads exactly as it would the first time', t => {
  const dir = folder(t, { repeats: 4 }), file = repeat => join(dir, idOf(repeat) + '.jsonl');
  const crashed = put(dir, run(1, 'crashed'));
  put(dir, run(1, proposed, crashed));
  put(dir, run(2, proposed));
  put(dir, run(3, noAction));
  put(dir, run(4, noAction));
  const plain = (d, at) => JSON.parse(JSON.stringify([d.queue, [...d.sources], [...d.previous], [...d.caseByRun], d.pin])
    .replaceAll(JSON.stringify(at).slice(1, -1), ''));
  let copies = 0;
  const check = ([proposals, no_proposal, incomplete, unreadable], unassigned = 0) => {
    const again = read(dir), copy = join(dir, 'copy' + ++copies);
    mkdirSync(copy);
    for (const f of readdirSync(dir)) if (/\.json(l)?$/.test(f)) copyFileSync(join(dir, f), join(copy, f));
    assert.deepEqual(plain(again, dir), plain(read(copy), copy));
    read(dir); // Keep this folder's answers for the next change.
    const q = again.queue;
    assert.deepEqual([q.proposals.length, q.no_proposal.length, q.incomplete.length, q.unreadable.length, q.unassigned_files],
      [proposals, no_proposal, incomplete, unreadable, unassigned]);
    return again;
  };
  const when = new Date('2026-01-01T00:00:00Z');
  utimesSync(file(2), when, when);
  check([2, 2, 0, 0]);
  check([2, 2, 0, 0]);

  // Same length and same modified time: only the bytes tell.
  const good = readFileSync(file(2)), before = statSync(file(2));
  writeFileSync(file(2), good.toString('utf8').replace('"attempt":1', '"attempt":2'));
  utimesSync(file(2), when, when);
  assert.deepEqual([statSync(file(2)).size, statSync(file(2)).mtimeMs], [before.size, before.mtimeMs]);
  check([1, 2, 0, 1]);
  writeFileSync(file(2), good.subarray(0, -9));
  check([1, 2, 0, 1]);
  writeFileSync(file(2), good);
  check([2, 2, 0, 0]);

  // A valid log of the same run with another ending is a new answer, not a kept one.
  put(dir, run(2, noAction));
  check([1, 3, 0, 0]);
  writeFileSync(file(2), good);

  rmSync(file(3));
  check([2, 1, 1, 0]);
  mkdirSync(file(3)); // Listed but unreadable. The failure must not outlive its cause.
  assert.equal(read(dir).queue.unreadable.length, 1);
  rmSync(file(3), { recursive: true });
  put(dir, run(3, noAction));
  check([2, 2, 0, 0]);

  // Two runs trade contents, then trade back.
  const trade = () => {
    renameSync(file(2), join(dir, 'held'));
    renameSync(file(3), file(2));
    renameSync(join(dir, 'held'), file(3));
  };
  trade();
  check([1, 1, 0, 2]);
  trade();
  check([2, 2, 0, 0]);
  renameSync(file(4), join(dir, 'renamed.jsonl'));
  check([2, 2, 0, 0]);

  writeFileSync(join(dir, 'batch.json'), JSON.stringify({ ...pin, repeats: 3 }));
  check([2, 1, 0, 0], 1);
  writeFileSync(join(dir, 'batch.json'), JSON.stringify({ ...pin, repeats: 4 }));
  check([2, 2, 0, 0]);
});

test('editing a returned queue never changes the next one', t => {
  const dir = folder(t);
  put(dir, run(1, proposed, put(dir, run(1, 'crashed'))));
  put(dir, run(2, noAction));
  const first = read(dir), expected = structuredClone(first);
  for (const d of [first, read(dir)]) {
    assert.equal(d.previous.size, 1);
    for (const record of [...d.sources.values(), ...d.previous.values()]) for (const field of Object.keys(record)) record[field] = 'edited';
    d.sources.clear();
    d.queue.proposals.push('edited');
    d.pin.card.model = 'edited';
  }
  assert.deepEqual(read(dir), expected);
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
