// node scripts/e1-discovery.mjs dev-2 --review --commitment <original overlap receipt>
// The dev-2 owner pass never opens comparison, even after finalization.
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { NAME } from '../e1/batch.mjs';
import { discoveryQueue, reviewCohort } from '../e1/discovery.mjs';
import { decisionCard } from '../e1/discovery-card.mjs';
import { discoveryHtml } from '../e1/discovery-html.mjs';
import { openNotes } from '../e1/discovery-notes.mjs';
import { reviewReader } from '../e1/discovery-review.mjs';
import { loadCommitment } from '../e1/review-commitment.mjs';
import { overlapRoot, reviewOverlap } from '../e1/review-overlap.mjs';

const root = fileURLToPath(new URL('../outputs/e1-runlogs/', import.meta.url));

async function serve(discovery, folder, batch, notes, options) {
  const { queue, sources } = discovery;
  const review = notes && reviewReader(discovery, folder, batch, notes, options);
  const server = createServer((req, res) => {
    const send = (status, body, type = 'text/html', location) => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        ...(location && { Location: location }), 'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"
          + (review ? "; script-src 'self'; connect-src 'self'" : '') });
      res.end(body);
    };
    const host = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== `http://${host}`))
      return send(403, 'Forbidden');
    if (req.method !== 'GET' && !(review && req.method === 'POST' && req.headers.origin === `http://${host}`))
      return send(405, 'Read only');
    if (review) return review(req, send).catch(() => send(409, 'Review unavailable. Check the saved run and notes.'));
    const n = req.url === '/' ? 1 : /^\/[1-9]\d*$/.test(req.url) ? Number(req.url.slice(1)) : 0;
    if (!n || (req.url !== '/' && n > queue.proposals.length)) return send(404, 'Not found');
    const source = sources.get(queue.proposals[n - 1]);
    const card = source ? decisionCard(source) : null;
    return send(source && !card ? 409 : 200, discoveryHtml(queue, n, card));
  });
  if (notes) server.once('close', notes.close);
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

export function main(args, { notesDir = resolve(root, '../e1-discovery'), assignmentDir = overlapRoot,
  commitmentsDir = fileURLToPath(new URL('../e1/review-commitments/', import.meta.url)) } = {}) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true,
    options: { from: { type: 'string' }, json: { type: 'boolean' }, serve: { type: 'boolean' }, review: { type: 'boolean' },
      reviewer: { type: 'string' }, commitment: { type: 'string' },
      'cohort-digest': { type: 'boolean' }, 'check-cohort': { type: 'string' } } });
  const [batch] = positionals;
  const expected = values['check-cohort'];
  const modes = [values.serve, values.json, values.review, values['cohort-digest'], expected !== undefined];
  if (positionals.length !== 1 || !NAME.test(batch) || modes.filter(Boolean).length > 1
      || (expected !== undefined && !/^[a-f0-9]{64}$/.test(expected)))
    throw new Error('usage: node scripts/e1-discovery.mjs <batch> [--from <batch folder>] [--json | --cohort-digest | --check-cohort <sha256> | --serve | --review [--reviewer <name> | --commitment <sha256>]]');
  const folder = resolve(values.from ?? resolve(root, batch));
  if (batch === 'dev-2' && values.review) {
    const receipt = values.commitment;
    if (values.reviewer !== undefined || !/^[a-f0-9]{64}$/.test(receipt ?? ''))
      throw Error('dev-2 requires owner review with --commitment <original overlap receipt>');
    const verify = discovery => reviewOverlap(discovery, assignmentDir, { verify: receipt });
    const discovery = discoveryQueue(folder, batch);
    verify(discovery);
    // One durable owner pass across worktrees. Never import pre-freeze notes.
    const notes = openNotes(resolve(assignmentDir, batch, 'owner.sqlite'), receipt);
    return serve(discovery, folder, batch, notes, { verify });
  }
  if (values.commitment !== undefined) throw Error('--commitment requires dev-2 --review');
  // Read-only modes disclose nothing, so only review loads the commitment. The reader re-reads it at each disclosure.
  const commitments = () => loadCommitment(commitmentsDir, batch), reviewer = values.reviewer ?? null;
  const commitment = values.review ? commitments() : null;
  // A second reviewer is only one the commitment names, and keeps a notes file of their own.
  if (reviewer !== null && (!values.review || reviewer !== commitment?.overlap?.reviewer))
    throw new Error(`No committed blind overlap for reviewer ${reviewer} in ${batch}`);
  const notesFile = name => resolve(notesDir, `${batch}${name ? '.' + name : ''}.sqlite`);
  const discovery = discoveryQueue(folder, batch);
  if (values['cohort-digest'] || expected) {
    const { digest } = reviewCohort(discovery);
    if (expected && expected !== digest) throw Error('Review cohort does not match the expected digest');
    return digest;
  }
  if (values.serve || values.review) return serve(discovery, folder, batch,
    values.review ? openNotes(notesFile(reviewer)) : null,
    { commitments, reviewer, overlap: reviewer ? commitment.overlap.runs : null, notesFile });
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
    console.log(typeof output === 'string' ? output : `Open ${output.url} for decision review. Ctrl+C stops it.`);
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
