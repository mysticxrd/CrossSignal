// node scripts/e1-discovery.mjs dev-2 [--from <batch folder>] [--json | --serve]
// Reads a local development batch without running or grading it. --json includes the ordered blind IDs.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NAME } from '../e1/batch.mjs';
import { discoveryQueue } from '../e1/discovery.mjs';
import { decisionCard } from '../e1/discovery-card.mjs';
import { discoveryHtml } from '../e1/discovery-html.mjs';

const root = fileURLToPath(new URL('../outputs/e1-runlogs/', import.meta.url));

// Pin once. Re-read only the requested log against its original head on every visit.
async function serve({ queue, sources }) {
  const server = createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'" });
      res.end(body);
    };
    const host = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`))
      return send(403, 'Forbidden');
    if (req.method !== 'GET') return send(405, 'Read only');
    const n = req.url === '/' ? 1 : /^\/[1-9]\d*$/.test(req.url) ? Number(req.url.slice(1)) : 0;
    if (!n || (req.url !== '/' && n > queue.proposals.length)) return send(404, 'Not found');
    const source = sources.get(queue.proposals[n - 1]);
    const card = source ? decisionCard(source) : null;
    return send(source && !card ? 409 : 200, discoveryHtml(queue, n, card));
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

export function main(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: { from: { type: 'string' }, json: { type: 'boolean' }, serve: { type: 'boolean' } } });
  const [batch] = positionals;
  if (positionals.length !== 1 || !NAME.test(batch) || (values.serve && values.json))
    throw new Error('usage: node scripts/e1-discovery.mjs <batch> [--from <batch folder>] [--json | --serve]');
  const discovery = discoveryQueue(values.from ? resolve(values.from) : resolve(root, batch), batch);
  if (values.serve) return serve(discovery);
  const q = discovery.queue;
  if (values.json) return JSON.stringify(q, null, 2);
  return [
    `Planned runs ${q.planned} · Proposals ${q.proposals.length} · Cases with proposals ${q.cases_with_proposals}`,
    `No proposal ${q.no_proposal.length} · Exhausted restarts ${q.exhausted.length}`,
    `Incomplete ${q.incomplete.length} · Unreadable ${q.unreadable.length}`,
    `Unassigned files ${q.unassigned_files} · Duplicate files ${q.duplicate_files}`,
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = await main(process.argv.slice(2));
    console.log(typeof output === 'string' ? output : `Open ${output.url} for read-only decision review. Ctrl+C stops it.`);
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
