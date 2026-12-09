// Ticket 30c: the replay page's own check, run as the browser runs it: the inline script the page carries, in a vm
// context with Node's WebCrypto standing in for the browser's. The expected values are the manifest's, fixed in the
// page, so a changed byte, a dropped line and another run's whole, valid log each fail, naming the line.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { newProof, sha256, writeOts } from '../db/ots.mjs';
import { exportBatch } from '../e1/export.mjs';
import { checkReplay, checkScript, checkSection, EXPLORER, stampState, stampText } from '../e1/view-check.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const exported = exportBatch(fixtures), manifest = JSON.parse(exported.manifest);
const [entry, other] = manifest.runs, textOf = e => exported.files.find(f => f.name === `${e.run_id}.jsonl`).text;
const expect = { run_id: entry.run_id, batch: 'fixture', sha256: entry.masked.sha256, head: entry.masked.head };
const bytes = text => new TextEncoder().encode(text);
const lines = textOf(entry).split('\n');
const edited = (i, edit) => lines.map((line, k) => (k === i ? edit(line) : line)).join('\n');

// Runs the page's inline script against `body` served as the .jsonl beside it; returns what the page shows.
async function pageShows(body, { status = 200, script = checkScript(`${entry.run_id}.jsonl`, expect) } = {}) {
  const out = { textContent: '', className: '' }, asked = [];
  const context = vm.createContext({ crypto: globalThis.crypto, TextEncoder, TextDecoder, Error,
    document: { getElementById: id => (id === 'e1-check' ? out : null) },
    fetch: async url => { asked.push(url); return new Response(body, { status }); } });
  vm.runInContext(script.replace(/^<script>|<\/script>$/g, ''), context);
  await context.e1Check;
  return { ...out, asked };
}

test('the published log checks out in the browser, against the values fixed in the page', async () => {
  assert.deepEqual(await checkReplay(bytes(textOf(entry)), expect, crypto.subtle), { ok: true });
  const shown = await pageShows(textOf(entry));
  assert.deepEqual(shown, { textContent: '✓ Your browser checked this file against the manifest.', className: 'checked',
    asked: [`${entry.run_id}.jsonl`] });
});

test('a changed byte, a dropped line and another run\'s whole log each fail, naming the line', async () => {
  const last = lines.length - 2;
  const cases = [
    ['a byte changed mid-file', edited(5, line => line.replace('"type":"', '"type":"x')), 6, /it or the line after it was changed/],
    ['a byte changed in the last line', edited(last, line => line.replace('"type":"', '"type":"x')), last + 1, /it was changed, or the file stops after it/],
    ['a byte that breaks the JSON', edited(3, line => line.replace('{', '[')), 4, /not JSON/],
    ['a dropped line', lines.filter((_, k) => k !== 5).join('\n'), 6, /a line is missing or moved/],
    ['another run\'s whole log', textOf(other), 1, /another run's header/],
    ['the closing line cut off', lines.slice(0, -2).join('\n') + '\n', last, /the file stops after it/],
    ['a byte-order mark', '\uFEFF' + textOf(entry), 1, /not JSON/],
    ['a torn last line', textOf(entry).slice(0, -1), lines.length - 1, /does not end with a whole line/],
  ];
  // An empty file is named as empty, never blamed on a line it does not have.
  assert.deepEqual(await checkReplay(bytes(''), expect, crypto.subtle), { ok: false, line: null, reason: 'the file is empty' });
  assert.equal((await pageShows('')).textContent, '✗ This file does not match the manifest (the file is empty).');
  for (const [name, text, line, reason] of cases) {
    const result = await checkReplay(bytes(text), expect, crypto.subtle);
    assert.equal(result.ok, false, name);
    assert.equal(result.line, line, name);
    assert.match(result.reason, reason, name);
    const shown = await pageShows(text);
    assert.equal(shown.className, 'broken', name);
    assert.ok(shown.textContent.startsWith(`✗ This file does not match the manifest: line ${line} (`), name);
  }
  // A byte that is not UTF-8 is named as such, never repaired into a different line by the decoder.
  const broken = bytes(textOf(entry));
  broken[200] = 0xff;
  assert.deepEqual(await checkReplay(broken, expect, crypto.subtle), { ok: false, line: null, reason: 'the file is not UTF-8 text' });
  // The chain alone is not the claim: the file must also be the exact bytes the manifest lists.
  const wrongSha = { ...expect, sha256: '0'.repeat(64) };
  assert.deepEqual(await checkReplay(bytes(textOf(entry)), wrongSha, crypto.subtle),
    { ok: false, line: null, reason: 'the file is not the bytes the manifest names' });
  const shown = await pageShows(textOf(entry), { script: checkScript(`${entry.run_id}.jsonl`, wrongSha) });
  assert.equal(shown.textContent, '✗ This file does not match the manifest (the file is not the bytes the manifest names).');
});

test('a fetch that fails says the browser could not check, never a check', async () => {
  const shown = await pageShows('Not found', { status: 404 });
  assert.equal(shown.textContent, 'Your browser could not check this file: HTTP 404.');
  assert.equal(shown.className, '');
});

test('the values the page carries cannot close its script', () => {
  const script = checkScript('x.jsonl', { ...expect, run_id: '</script><script>alert(1)</script>' });
  assert.equal(script.match(/<\/script>/g).length, 1);
  assert.match(script, /\\u003c\/script>/);
});

function proofWith(attestations) {
  const digest = sha256(Buffer.from(exported.manifest)), { tree, tip } = newProof(digest, Buffer.alloc(16, 1));
  tip.attestations.push(...attestations);
  return writeOts(digest, tree);
}

test('the stamp line reads the proof offline: a Bitcoin block, pending calendars, or none', () => {
  const section = proof => checkSection({ batch: 'fixture', entry, proof, manifestUrl: 'https://m.example/runlogs-fixture.json', proofUrl: 'https://m.example/p.ots' });
  const pending = { kind: 'pending', uri: 'https://alice.calendar.opentimestamps.org' };
  const mined = proofWith([pending, { kind: 'bitcoin', height: 927110 }, { kind: 'bitcoin', height: 927104 }]);
  assert.deepEqual(stampState(mined), { kind: 'bitcoin', height: 927104 });
  // The block is the proof's claim, read offline; the page says so and names the command that checks it.
  assert.match(section(mined), new RegExp(`The proof names <a href="${EXPLORER}927104">Bitcoin block 927104</a>; <code>ots verify</code> checks that claim`));
  assert.equal(stampText(stampState(mined)), 'Bitcoin block 927104, as the proof claims');
  assert.match(section(mined), /ots verify runlogs-fixture.json.ots/);
  assert.match(section(proofWith([pending])), /Stamp: sent to the calendars, Bitcoin pending\./);
  assert.deepEqual(stampState(null), { kind: 'none' });
  // A proof that holds only an attestation this reader does not know is not called a stamp.
  const unknown = proofWith([{ kind: 'unknown', tag: '0102030405060708', payload: Buffer.from([0]) }]);
  assert.deepEqual(stampState(unknown), { kind: 'none' });
  assert.match(section(unknown), /Stamp: not stamped\./);
  const unstamped = section(null);
  assert.match(unstamped, /Stamp: not stamped\./);
  assert.doesNotMatch(unstamped, /ots verify|\.ots/);
  // The by-hand check names the file and the sha256 the manifest lists for it.
  assert.match(unstamped, new RegExp(`<pre>sha256sum ${entry.run_id}.jsonl\n# ${entry.masked.sha256}</pre>`));
});
