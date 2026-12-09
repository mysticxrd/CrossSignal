// Ticket 30b: the public `/e1` pages, a pure function of committed files (decisions `static-assets`, `committed-html`):
// the results page, which opens with the README's own result block and lists every run of every exported batch, and
// one replay page (e1/view-run-html.mjs) per published masked log. A published log must be under the asset limit,
// keep its hash chain, and be the exact bytes and head its batch's manifest names, under a manifest whose proof (if
// any) was made for its bytes; anything else refuses the whole site, so no page is ever drawn from an unbound log.
// No clock, no locale: the same files give the same bytes, which `npm run lint` checks.
import { parseOts, sha256 as digestOf } from '../db/ots.mjs';
import { renderResultBlock } from './result-block.mjs';
import { sha256, verifyChain } from './run-log.mjs';
import { checkSection, stampState, stampText } from './view-check.mjs';
import { CSS, escapeHtml as h, usd } from './view-html.mjs';
import { STRIP } from './view.mjs';
import { runView } from './view-run.mjs';
import { runHtml } from './view-run-html.mjs';

export const REPO = 'https://github.com/mysticxrd/CrossSignal/blob/main/';
// The same files' raw bytes, for the replay page's by-hand check. They point at main, so the pages are deployed only
// from a clean checkout at origin/main (scripts/deploy-replay.mjs refuses anything else).
export const RAW = 'https://raw.githubusercontent.com/mysticxrd/CrossSignal/main/';
// Cloudflare's static-asset limit for one file.
export const MAX_BYTES = 25 * 1024 * 1024;
export const PLAIN = /^(?!\.+$)[A-Za-z0-9._-]+$/;

function refuse(message) {
  throw Object.assign(new Error(`site_refused: ${message}`), { code: 'site_refused' });
}

// A published log bound to its batch's manifest, or a refusal naming the file and the reason, never a value.
function checkLog(batch, entries, runId, text, maxBytes) {
  const where = `public/e1/${batch}/${runId}.jsonl`;
  if (!PLAIN.test(runId)) refuse(`${where}: the run id is not a plain name`);
  if (Buffer.byteLength(text) > maxBytes) refuse(`${where} is over the 25 MiB asset limit`);
  const chain = verifyChain(text);
  if (!chain.ok) refuse(`${where} breaks its hash chain at seq ${chain.error.seq}: ${chain.error.reason}`);
  const entry = entries.find(r => r.run_id === runId);
  if (!entry) refuse(`${where} is not in batch ${batch}'s manifest`);
  if (sha256(text) !== entry.masked.sha256) refuse(`${where} is not the bytes its manifest names (sha256)`);
  if (chain.head !== entry.masked.head) refuse(`${where} does not end at the head its manifest names`);
  const header = chain.events[0];
  if (header.run_id !== runId || header.batch !== batch) refuse(`${where}: its header names another run or batch`);
  return chain.events;
}

// The result block's Markdown subset as HTML: paragraphs, one list, bold, code and links (repository paths to GitHub).
function blockHtml(markdown) {
  const inline = text => h(text)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${/^https:/.test(url) ? url : REPO + url}">${label}</a>`)
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const out = [];
  for (const line of markdown.split('\n').filter(l => l && !l.startsWith('<!--'))) {
    if (line.startsWith('- ')) {
      if (out.at(-1) !== '</ul>') out.push('<ul>'); else out.pop();
      out.push(`<li>${inline(line.slice(2))}</li>`, '</ul>');
    } else out.push(`<p>${inline(line)}</p>`);
  }
  return out.join('\n');
}

const yes = (value, scored) => !scored ? 'not graded' : value === null || value === undefined ? 'not recorded' : value ? 'yes' : 'no';
// One run's line: its figures from the results file when the batch has one, else the manifest's status only.
function runLine(batch, run, published) {
  const id = published ? `<a href="${h(batch)}/${h(run.run_id)}">${h(run.run_id)}</a>` : h(run.run_id);
  const figures = run.superseded ? ['void or crashed: not graded, its spend counts', usd(run.spent_micros)]
    : run.scored === undefined ? ['not graded yet']
      : [`pass ${yes(run.pass, run.scored)}`, `thin ${yes(run.thin, run.scored)}`,
        `coverage ${run.coverage ? `${run.coverage.groups_seen}/${run.coverage.groups}` : 'none'}`, `${run.calls} call${run.calls === 1 ? '' : 's'}`, usd(run.spent_micros)];
  return `<li>${id} · ${h(run.case_id)}${run.repeat ? ` · repeat ${h(run.repeat)}` : ''} · ${h(run.status.replaceAll('_', ' '))} · ${figures.map(h).join(' · ')}`
    + ` · ${published ? 'replay' : run.head === null ? 'no log' : 'not published'}</li>`;
}

function batchSection({ batch, manifest, proof, stamp, results, logs }) {
  // A planned run whose every log was void or crashed keeps a placeholder row (e1/results.mjs); its logs are listed instead.
  const superseded = results?.superseded.map(r => ({ ...r, superseded: true })) ?? [];
  const runs = results ? [...results.runs.filter(r => r.head !== null || !superseded.some(s => s.run_id === r.run_id)), ...superseded] : manifest.runs;
  const file = name => `<a href="${REPO}reports/e1/${h(name)}">${h(name)}</a>`;
  return `<section><h2>Batch ${h(batch)}</h2>
<p>Manifest ${file(`runlogs-${batch}.json`)} · proof ${proof ? file(`runlogs-${batch}.json.ots`) : 'none'} · ${h(stampText(stamp))}</p>
<p>${results ? `Results ${file(`results-${batch}.json`)}, ${results.grader_version ? `graded by code (grader ${h(results.grader_version.slice(0, 12))})` : 'no run graded yet'}` : 'No results file yet.'}</p>
<ul class="runs">
${runs.map(run => runLine(batch, run, logs.has(run.run_id))).join('\n')}
</ul></section>`;
}

const INDEX_CSS = `.lede{font-size:17px}.runs li{padding:4px 0;border-top:1px solid var(--line)}`;
function indexHtml(block, batches) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CrossSignal · E1 results</title><style>${CSS}${INDEX_CSS}</style></head><body><main>
<h1>CrossSignal</h1>
<p class="lede">An AI agent that finds why a merchant's revenue dipped and proposes a fix a person approves.</p>
<section class="strip" aria-label="What is real"><p>Simulated merchant world, anchored to Razorpay WooCommerce plugin issues #670 and #664 · ${h(STRIP.trigger)}</p></section>
<section>
${blockHtml(renderResultBlock(block))}
<p>Links: <a href="${REPO}e1/preregistration.json">how the test was sealed</a> · <a href="${REPO}docs/credits.md">credits</a></p>
</section>
<section><h2>All runs</h2><p>${batches.length ? 'Every run of every exported batch, with its replay where it is published.' : 'No batch is exported yet.'}</p></section>
${batches.map(batchSection).join('\n')}
</main></body></html>
`;
}

// The site's pages as a Map from a path under public/e1/ to its text. `block` is the result block's inputs
// (scripts/e1-result-block.mjs committedInputs); each batch is { batch, manifest: its text, proof: its .ots bytes or
// null, results: the parsed results file or null, logs: Map run id → published masked log text }. `maxBytes`, the
// asset limit, is lowered only by tests.
export function siteFiles({ block, batches }, { maxBytes = MAX_BYTES } = {}) {
  const pages = new Map(), seen = [];
  for (const b of [...batches].sort((x, y) => (x.batch < y.batch ? -1 : 1))) {
    if (!PLAIN.test(b.batch)) refuse(`batch ${JSON.stringify(b.batch)} is not a plain name`);
    const manifest = JSON.parse(b.manifest);
    if (manifest.batch !== b.batch) refuse(`reports/e1/runlogs-${b.batch}.json is batch ${manifest.batch}'s`);
    if (b.proof && !parseOts(b.proof).digest.equals(digestOf(Buffer.from(b.manifest))))
      refuse(`reports/e1/runlogs-${b.batch}.json changed after it was stamped; restore it with git, never re-stamp a manifest`);
    const stamp = stampState(b.proof);
    // The results file must grade this batch's exported logs: every head it names is one the manifest names.
    const heads = new Set(manifest.runs.map(r => r.original.head));
    if (b.results && (b.results.batch !== b.batch || ![...b.results.runs, ...b.results.superseded].every(r => r.head === null || heads.has(r.head))))
      refuse(`reports/e1/results-${b.batch}.json grades other logs than runlogs-${b.batch}.json names`);
    for (const [runId, text] of [...b.logs].sort(([x], [y]) => (x < y ? -1 : 1))) {
      const events = checkLog(b.batch, manifest.runs, runId, text, maxBytes);
      const page = runHtml(runView(events, { results: b.results }), {
        nav: `<p><a href="../">All runs</a> · <a href="${h(runId)}.jsonl">the masked log</a></p>`
          + checkSection({ batch: b.batch, entry: manifest.runs.find(r => r.run_id === runId), proof: b.proof,
            manifestUrl: `${RAW}reports/e1/runlogs-${b.batch}.json`, proofUrl: `${RAW}reports/e1/runlogs-${b.batch}.json.ots` }) });
      if (Buffer.byteLength(page) > maxBytes) refuse(`public/e1/${b.batch}/${runId}.html would be over the 25 MiB asset limit`);
      pages.set(`${b.batch}/${runId}.html`, page);
    }
    seen.push({ ...b, manifest, stamp });
  }
  pages.set('index.html', indexHtml(block, seen));
  return pages;
}
