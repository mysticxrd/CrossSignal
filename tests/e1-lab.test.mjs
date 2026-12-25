// Ticket 28c: the lab over HTTP. A real session on a development case, driven by the oracle code policy through the
// server's own forms: advance to a proposal, approve it with the hash the page shows, and see a second decision
// refused. Every expected value comes from the session log, never a literal.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { POLICY } from '../e1/policy.mjs';
import { runAt } from '../e1/view.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { openLab } from '../scripts/e1-lab.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

const { cases } = JSON.parse(readFileSync(keysPath, 'utf8'));
// A capture large enough to need a second confirmation, with time to decide.
const capture = cases.find(({ key }) => key.cause === 'late_authorization'
  && key.recoverable_paise > POLICY.escalate_above.captured_paise && key.deadline - key.now > POLICY.deadline_soon_s);
const watch = { ...SESSION_WATCH, stamp: async () => ({ fixed: 'resolved', reason: null, windows: [] }) };

// A folder whose labs all close before it is removed.
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-lab-')), labs = [];
  t.after(async () => {
    for (const l of labs) await l.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, labs };
}

// An action blocks this process, server included, for seconds. Past its 5 s keep-alive the server drops an idle socket
// that fetch may still reuse, so every request opens its own.
const ownSocket = { connection: 'close' };

async function lab({ dir, labs }) {
  const opened = await openLab({ caseId: capture.id, policy: 'oracle', dir, lockPath: join(dir, 'batch.lock'), watch });
  labs.push(opened);
  const post = async (path, fields, origin = opened.url) => {
    const body = new URLSearchParams(fields);
    const res = await fetch(`${opened.url}${path}`, { method: 'POST', body, redirect: 'manual', headers: { ...ownSocket, origin } });
    await opened.idle();
    return res;
  };
  const get = async () => (await fetch(`${opened.url}/`, { headers: { ...ownSocket, origin: opened.url } })).text();
  return { ...opened, post, get };
}
const of = (events, type) => events.filter(e => e.type === type);
const field = (html, name) => html.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1];

test('the lab drives a session to a proposal and takes one decision with the hash its page shows', async t => {
  const f = folder(t);
  const l = await lab(f);
  assert.equal(l.server.address().address, '127.0.0.1');
  assert.equal((await l.post('/advance', { by: '1h' })).status, 303);
  const ready = of(l.session.events(), 'notice').find(e => e.template === 'proposal_ready');
  assert.ok(ready, 'an hour on, the oracle has proposed');
  const page = await l.get();
  assert.deepEqual([field(page, 'run_id'), field(page, 'priced_hash')], [ready.run_id, ready.figures.priced_hash]);
  assert.ok(ready.figures.priced.escalations.length > 0, 'the case needs a second confirmation');

  // Approve with a box ticked for each escalation, as the form asks.
  const identity = [['run_id', ready.run_id], ['priced_hash', ready.figures.priced_hash]];
  assert.equal((await l.post('/decide', identity)).status, 400);
  assert.equal(of(l.session.events(), 'fix_finished').length, 0);
  const fields = [...identity, ['approved', 'yes'],
    ...ready.figures.priced.escalations.map(x => ['confirm', x])];
  assert.equal((await l.post('/decide', fields)).status, 303);
  const finished = of(l.session.events(), 'fix_finished');
  assert.deepEqual([finished.length, finished[0].run_id, finished[0].approved, finished[0].provenance], [1, ready.run_id, true, 'person']);
  // The same form again is refused by the session, and the page says so; nothing more is written.
  const before = l.session.events().length;
  await l.post('/decide', fields);
  assert.equal(of(l.session.events(), 'fix_finished').length, 1);
  assert.equal(l.session.events().length, before);
  assert.ok((await l.get()).includes('no longer awaiting a decision'));

  // Restarted on the same folder, the lab reopens the session on its log.
  const events = l.session.events();
  await l.close();
  const again = await lab(f);
  assert.deepEqual(again.session.events(), events);
  const reopened = await again.get();
  assert.ok(reopened.includes(`Session log at seq ${events.at(-1).seq} of ${events.at(-1).seq}`));
  assert.ok(reopened.includes('Verification stamp') && !reopened.includes('action="/stop"'));
});

test('the execution stop form writes the run stop file and a later approval records stop_on', async t => {
  const f = folder(t), { dir } = f;
  const l = await lab(f);
  assert.ok(!(await l.get()).includes('action="/stop"'));
  await l.post('/advance', { by: '1h' });
  const ready = of(l.session.events(), 'notice').find(e => e.template === 'proposal_ready');
  const stop = (await l.get()).match(/<form method="post" action="\/stop">[\s\S]*?<\/form>/)?.[0];
  assert.ok(stop?.includes('Stop this fix'));
  const runId = field(stop, 'run_id');
  assert.equal(runId, ready.run_id);
  const controls = join(dir, 'lab', 'controls');
  const moved = join(dir, 'controls-moved');
  renameSync(controls, moved);
  try {
    await l.post('/stop', { run_id: runId });
    assert.ok((await l.get()).includes('Could not stop the fix'));
  } finally {
    renameSync(moved, controls);
  }
  assert.equal((await l.post('/stop', { run_id: runId })).status, 303);
  assert.ok(existsSync(join(controls, `stop-${runId}`)));
  assert.ok(!(await l.get()).includes('Could not stop the fix'));

  await l.post('/decide', [['run_id', runId], ['priced_hash', ready.figures.priced_hash], ['approved', 'yes'],
    ...ready.figures.priced.escalations.map(x => ['confirm', x])]);
  const finished = of(l.session.events(), 'fix_finished')[0];
  const run = runAt(readFileSync(join(dir, 'lab', 'runs', `${finished.run.run_id}.jsonl`), 'utf8')).events;
  const [decision] = of(run, 'decision');
  assert.deepEqual([decision.approved, decision.reason, of(run, 'op_intent').length], [false, 'stop_on', 0]);
  const html = await l.get();
  assert.ok(html.includes('the merchant stopped this fix') && html.includes('Verification stamp'));
  assert.ok(html.includes('you stopped the fix') && html.includes('No check has finished for this fix.'));
  assert.ok(!html.includes('action="/stop"') && !html.includes('action="/decide"'));
});

test('a stale page is refused, and only the lab\'s own page can post to it', async t => {
  const f = folder(t);
  const l = await lab(f);
  assert.equal((await l.post('/advance', { by: '1h' }, 'http://evil.example')).status, 403);
  assert.equal(of(l.session.events(), 'clock_advance').length, 0);
  const status = await new Promise((ok, fail) => {
    const req = request(`${l.url}/advance`, { method: 'POST', headers: { host: 'evil.example' } }, res => ok(res.statusCode));
    req.on('error', fail);
    req.end('by=1h');
  });
  assert.equal(status, 403);
  await l.post('/advance', { by: '1h' });
  const ready = of(l.session.events(), 'notice').find(e => e.template === 'proposal_ready');
  await l.post('/decide', { run_id: ready.run_id, priced_hash: '0'.repeat(64), approved: 'yes' });
  assert.equal(of(l.session.events(), 'fix_finished').length, 0);
  assert.ok((await l.get()).includes('priced proposal changed'));
  // While an action runs the page reloads itself every second, and offers no decision.
  let release;
  l.session.advance = () => new Promise(ok => { release = ok; });
  try {
    await fetch(`${l.url}/advance`, { method: 'POST', body: new URLSearchParams({ by: '1h' }), redirect: 'manual', headers: { ...ownSocket, origin: l.url } });
    const busy = await l.get();
    assert.ok(busy.includes('http-equiv="refresh"') && !busy.includes('action="/decide"') && busy.includes('Working'));
    await fetch(`${l.url}/advance`, { method: 'POST', body: new URLSearchParams({ by: '6h' }), redirect: 'manual', headers: { ...ownSocket, origin: l.url } });
    assert.ok((await l.get()).includes('Another action is still running'));
  } finally {
    release?.();
  }
  await l.idle();
  const after = await l.get();
  assert.ok(!after.includes('http-equiv="refresh"') && !after.includes('priced proposal changed') && !after.includes('Another action'), 'an action that ends clears its messages');
});

test('the lab cannot be framed, frees its lock when it cannot listen, and keeps its policy and folder', async t => {
  const f = folder(t), { dir } = f;
  const l = await lab(f);
  const res = await fetch(`${l.url}/`, { headers: ownSocket });
  assert.deepEqual([res.headers.get('x-frame-options'), res.headers.get('content-security-policy')], ['DENY', "frame-ancestors 'none'"]);
  const port = l.server.address().port;
  const asLocalhost = await new Promise((ok, fail) => {
    const req = request(`${l.url}/`, { headers: { host: `localhost:${port}` } }, r => { r.resume(); ok(r.statusCode); });
    req.on('error', fail);
    req.end();
  });
  assert.equal(asLocalhost, 200);
  await l.close();
  // A port already taken: the session it opened is closed again, so the batch lock is free for the next one.
  const blocker = (await import('node:net')).createServer();
  await new Promise(ok => blocker.listen(0, '127.0.0.1', ok));
  t.after(() => blocker.close());
  await assert.rejects(openLab({ caseId: capture.id, policy: 'oracle', dir, lockPath: join(dir, 'batch.lock'), watch, port: blocker.address().port }), { code: 'EADDRINUSE' });
  const reopened = await lab(f);
  // The session keeps the policy it started with; an inherited name or a path is no policy or session.
  await reopened.close();
  await assert.rejects(openLab({ caseId: capture.id, policy: 'checklist', dir, lockPath: join(dir, 'batch.lock'), watch }), /runs the oracle policy/);
  await assert.rejects(openLab({ caseId: capture.id, policy: 'constructor', dir, lockPath: join(dir, 'batch.lock'), watch }), /--policy is one of/);
  await assert.rejects(openLab({ caseId: capture.id, policy: 'oracle', dir: join(dir, 'nested'), sessionId: '../escape', lockPath: join(dir, 'batch.lock'), watch }), /--session/);
  assert.ok(!existsSync(join(dir, 'escape')));
});
