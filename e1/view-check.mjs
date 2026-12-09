// Ticket 30c: a replay page checks its own log in the visitor's browser (section 7 decision 10). The page carries what
// the stamped manifest names for the log (its sha256 and head, with the run and batch), fixed when the page is
// generated; an inline script fetches the .jsonl beside the page, walks its hash chain with SubtleCrypto and shows a
// check or the first line that fails. The expected values never come from the file being checked, so another run's
// whole, valid log fails too. The stamp line reads the manifest's proof offline: no network call at generation.
import { attestationsOf, parseOts } from '../db/ots.mjs';
import { escapeHtml as h } from './view-html.mjs';

export const EXPLORER = 'https://mempool.space/block/';

// The proof's state, read offline: the lowest Bitcoin block it claims, the calendars' promise, or nothing. A claimed
// block is not checked against Bitcoin here (that needs the network), so the pages call it the proof's claim and
// point to `ots verify`, which checks it.
export function stampState(proof) {
  if (!proof) return { kind: 'none' };
  const { digest, tree } = parseOts(proof), found = attestationsOf(digest, tree);
  const heights = found.filter(a => a.kind === 'bitcoin').map(a => a.height).sort((a, b) => a - b);
  if (heights.length) return { kind: 'bitcoin', height: heights[0] };
  return { kind: found.some(a => a.kind === 'pending') ? 'pending' : 'none' };
}
export const stampText = s => (s.kind === 'bitcoin' ? `Bitcoin block ${s.height}, as the proof claims` : s.kind === 'pending' ? 'sent to the calendars, Bitcoin pending' : 'not stamped');

// The check the page runs, as its own source: self-contained, no imports, so `checkReplay.toString()` is the script.
// `bytes` is the fetched file (an ArrayBuffer or byte array); `expect` is { run_id, batch, sha256, head }. Returns
// { ok: true } or { ok: false, line, reason }, `line` counted from 1 (null when no one line is at fault).
export async function checkReplay(bytes, expect, subtle) {
  const hex = async data => [...new Uint8Array(await subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
  // Strict UTF-8 with the BOM kept: a byte that is not text, or a BOM, is a fault on its own, not a silent repair.
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return { ok: false, line: null, reason: 'the file is not UTF-8 text' }; }
  if (text === '') return { ok: false, line: null, reason: 'the file is empty' };
  const lines = text.split('\n');
  if (lines.at(-1) !== '') return { ok: false, line: lines.length, reason: 'the file does not end with a whole line' };
  let prev = '0'.repeat(64);
  for (let i = 0; i < lines.length - 1; i++) {
    let event;
    try { event = JSON.parse(lines[i]); } catch { return { ok: false, line: i + 1, reason: 'it is not JSON' }; }
    if (event?.seq !== i) return { ok: false, line: i + 1, reason: 'its seq is out of place: a line is missing or moved' };
    if (event.prev !== prev) return { ok: false, line: Math.max(i, 1), reason: i === 0 ? 'it does not start the hash chain' : 'it or the line after it was changed: the hash chain breaks between them' };
    if (i === 0 && (event.run_id !== expect.run_id || event.batch !== expect.batch)) return { ok: false, line: 1, reason: 'it is another run\'s header' };
    prev = await hex(new TextEncoder().encode(lines[i]));
  }
  if (prev !== expect.head) return { ok: false, line: lines.length - 1, reason: 'it was changed, or the file stops after it: the chain does not end at the head the manifest names' };
  if (await hex(bytes) !== expect.sha256) return { ok: false, line: null, reason: 'the file is not the bytes the manifest names' };
  return { ok: true };
}

// The page's inline script: fetch the log beside the page, check it, say so. `globalThis.e1Check` lets a test await it.
export function checkScript(file, expect) {
  const data = JSON.stringify({ file, expect }).replaceAll('<', '\\u003c');
  return `<script>
${checkReplay.toString()}
globalThis.e1Check = (async ({ file, expect }) => {
  const out = document.getElementById('e1-check');
  try {
    const response = await fetch(file);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const result = await checkReplay(await response.arrayBuffer(), expect, crypto.subtle);
    out.className = result.ok ? 'checked' : 'broken';
    out.textContent = result.ok ? '✓ Your browser checked this file against the manifest.'
      : '✗ This file does not match the manifest' + (result.line ? ': line ' + result.line : '') + ' (' + result.reason + ').';
  } catch (error) {
    out.textContent = 'Your browser could not check this file: ' + error.message + '.';
  }
})(${data});
</script>`;
}

// The "Check this file" section of a replay page: the live check, the stamp and the commands to check it by hand.
// `entry` is the run's manifest entry; `proof` the manifest's .ots bytes or null; `manifestUrl` and `proofUrl` serve
// their raw bytes, so a saved link is the file `ots verify` reads. The stamp line is read from `proof` itself, so it
// can never describe another proof than the one it links.
export function checkSection({ batch, entry, proof, manifestUrl, proofUrl }) {
  const stamp = stampState(proof), file = `${entry.run_id}.jsonl`, manifest = `runlogs-${batch}.json`;
  const stampLine = stamp.kind === 'bitcoin'
    ? `The proof names <a href="${EXPLORER}${stamp.height}">Bitcoin block ${stamp.height}</a>; <code>ots verify</code> checks that claim, and the block's page shows when it was mined.`
    : `Stamp: ${stampText(stamp)}.`;
  return `<section><h2>Check this file</h2>
<p id="e1-check">Your browser has not checked this file yet.</p>
<p>${stampLine} Manifest <a href="${h(manifestUrl)}">${h(manifest)}</a>${proof ? ` · proof <a href="${h(proofUrl)}">${h(manifest)}.ots</a>` : ''}.</p>
<p class="muted">By hand: the file's sha256 must be the one the manifest lists${proof ? ', and the proof must hold the manifest' : ''}.</p>
<pre>sha256sum ${h(file)}
# ${h(entry.masked.sha256)}${proof ? `\nots verify ${h(manifest)}.ots` : ''}</pre>
${checkScript(file, { run_id: entry.run_id, batch, sha256: entry.masked.sha256, head: entry.masked.head })}</section>`;
}
