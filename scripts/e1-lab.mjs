// Ticket 28c: `npm run e1:lab`, one demo session in a browser on 127.0.0.1 (ticket 28's design, control flow 1-4).
//   npm run e1:lab -- --case dev-07 [--policy checklist] [--session lab] [--port 8787]
// A development case's world, a code policy as the investigator (no model, no spend: its own ledger at a ceiling of
// zero), the session under outputs/e1-lab/<session>/. `GET /` renders the logs on disk as they stand (decision
// `logs-only`); `POST /advance`, `/decide` and `/stop` start their action in the background and redirect, and the page
// refreshes once a second while it runs (`poll-1s`). Every check is the session's own: this server only passes the
// form's fields on. A stop is the file controls/stop-<run id> (`stop-file`). Start the same command again after a
// kill and the session reopens on its log (27d), under the policy it started with. Only the lab's own page reaches
// it: a Host or Origin other than this server's address is refused (no cross-site post, no DNS rebinding), and no
// page may frame it (no click steered onto Approve).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { buildCase } from '../e1/case.mjs';
import { fileControls } from '../e1/controls.mjs';
import { escapeHtml as h, viewHtml } from '../e1/view-html.mjs';
import { runAt, sessionView } from '../e1/view.mjs';
import { codeInvestigator } from '../e1/session-investigate.mjs';
import { SESSION_WATCH } from '../e1/session-watch.mjs';
import { NAME } from '../e1/batch.mjs';
import { openSession } from '../e1/session.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { sharedLockPath } from './e1-batch.mjs';
import { keysPath } from './run-e1-world-report.mjs';
import { methods } from './verify-e1.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const ADVANCE = ['1h', '6h', 'next_event'];
const read = path => (existsSync(path) ? readFileSync(path, 'utf8') : null);

// Opens the lab for development case `caseId` with code policy `policy` in `dir`, listening on 127.0.0.1:`port`
// (0 picks a free port). `idle()` settles once no action runs.
export async function openLab({ caseId, policy = 'checklist', dir, sessionId = 'lab', port = 0, lockPath = sharedLockPath(), watch = SESSION_WATCH }) {
  const c = JSON.parse(readFileSync(keysPath, 'utf8')).cases.find(x => x.id === caseId);
  requireThat(c, `no development case ${caseId}`);
  const policies = methods(c.key);
  requireThat(Object.hasOwn(policies, policy), `--policy is one of ${Object.keys(policies).join(', ')}, not ${policy}`);
  requireThat(typeof sessionId === 'string' && NAME.test(sessionId), `--session takes letters, digits, _ and - only, not ${sessionId}`);
  const spec = { ...c.spec, rows: loadDaily() };
  delete spec.from; // the draw window, which only the counterfactual check reads
  const home = join(dir, sessionId), controls = join(home, 'controls');
  mkdirSync(home, { recursive: true });
  const budget = new OrderBudget(join(home, 'ledger.sqlite'), 0);
  let session;
  try {
    session = openSession({ dir: home, sessionId, world: buildCase(spec), start: c.key.now, lockPath, watch,
      rebuild: fix => buildCase({ ...spec, fix }), investigate: codeInvestigator({ name: policy, policy: policies[policy], budget }),
      // Ticket 28f: the checklist beside every fix proposal, on the same zero-ceiling ledger.
      baseline: codeInvestigator({ name: 'checklist', policy: policies.checklist, budget }),
      controlsFor: header => fileControls(controls, header) });
    // Pin under the session's lock so a competing startup cannot change which investigator resumes a run.
    const policyPath = join(home, 'policy');
    const pinned = read(policyPath);
    requireThat(pinned === null || pinned === policy, `session ${sessionId} runs the ${pinned} policy, not ${policy}`);
    if (pinned === null) writeFileSync(policyPath, policy);
    mkdirSync(controls, { recursive: true });
  } catch (error) {
    try { session?.close(); } finally { budget.close(); }
    throw error;
  }

  // `refused` lasts only while the action it waited for runs; `lastError` until the next action starts.
  let running = null, lastError = null, refused = false, closing = false;
  const start = action => {
    if (closing) return;
    if (running) { refused = true; return; }
    lastError = null;
    running = Promise.resolve().then(action).catch(error => { lastError = String(error?.message ?? error); })
      .finally(() => { running = null; refused = false; });
  };
  const page = () => {
    const logged = runAt(read(join(home, 'session.jsonl')));
    if (logged.broken) return `<!doctype html><p>Session log breaks at seq ${h(logged.broken.seq)}: ${h(logged.broken.reason)}. Restart the lab.</p>`;
    const view = sessionView({ events: logged.events, runText: id => read(join(home, 'runs', `${id}.jsonl`)), live: true, wall: new Date().toISOString() });
    const busy = running !== null;
    const controlsHtml = `<section aria-label="Controls">${busy ? '<p><strong>Working…</strong> the page refreshes every second.</p>' : ''}
${refused && busy ? '<p class="broken">Another action is still running; wait for it to finish.</p>' : ''}${lastError ? `<p class="broken">${h(lastError)}</p>` : ''}<form method="post" action="/advance">${ADVANCE.map(by =>
  `<button name="by" value="${by}"${busy ? ' disabled' : ''}>${by === 'next_event' ? 'Next event' : `+${by}`}</button>`).join('')}</form></section>`;
    return viewHtml(view, { controls: controlsHtml, decide: !busy, refresh: busy });
  };

  let hosts;
  const server = createServer((req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'", ...headers });
      res.end(body);
    };
    if (!hosts.has(req.headers.host) || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) {
      return send(403, `Forbidden: the lab answers only its own page, at http://${[...hosts][0]}/.`);
    }
    if (req.method === 'GET' && req.url === '/') {
      try { return send(200, page()); } catch (error) { return send(500, `<p>The page could not be drawn: ${h(error?.message ?? error)}. Restart the lab.</p>`); }
    }
    if (req.method !== 'POST') return send(404, 'Not found');
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; if (body.length > 10000) req.destroy(); });
    req.on('end', () => {
      const form = new URLSearchParams(body);
      if (req.url === '/advance' && ADVANCE.includes(form.get('by'))) start(() => session.advance(form.get('by')));
      else if (req.url === '/decide') {
        const decision = form.get('approved');
        if (decision !== 'yes' && decision !== 'no') return send(400, 'Choose Approve or Reject.');
        start(() => session.decideFix({ runId: form.get('run_id'), pricedHash: form.get('priced_hash'), approved: decision === 'yes',
          approver: 'merchant', confirmed: form.getAll('confirm') }));
      } else if (req.url === '/stop' && NAME.test(form.get('run_id') ?? '')) {
        try {
          writeFileSync(join(controls, `stop-${form.get('run_id')}`), '');
          lastError = null;
        } catch (error) {
          lastError = `Could not stop the fix: ${error.message}. Restart the lab.`;
        }
      } else return send(400, 'Bad request');
      send(303, '', { location: '/' });
    });
  });
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok));
  } catch (error) {
    try { session.close(); } finally { budget.close(); }
    throw error;
  }
  const bound = server.address().port;
  hosts = new Set([`127.0.0.1:${bound}`, `localhost:${bound}`]);
  return {
    url: `http://127.0.0.1:${bound}`, session, server,
    idle: async () => { while (running) await running; },
    // Stops taking requests first, then lets the running action finish, then closes the session and its ledger.
    close: async () => {
      if (closing) return;
      closing = true;
      await new Promise(ok => { server.close(ok); server.closeAllConnections(); });
      while (running) await running;
      try { session.close(); } finally { budget.close(); }
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { case: { type: 'string' }, policy: { type: 'string', default: 'checklist' },
    session: { type: 'string', default: 'lab' }, port: { type: 'string', default: '8787' } } });
  try {
    const lab = await openLab({ caseId: values.case, policy: values.policy, sessionId: values.session, port: Number(values.port),
      dir: resolve(root, 'outputs/e1-lab') });
    console.log(`E1 lab: ${lab.url} (case ${values.case}, ${values.policy} policy; simulated, nothing is sent). Ctrl+C stops it.`);
    process.once('SIGINT', () => { lab.close().finally(() => process.exit(0)); });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
