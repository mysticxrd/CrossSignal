import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { attestationsOf, parseOts, sha256, writeOts } from '../db/ots.mjs';
import { main } from '../scripts/e1-export.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const leaf = (...attestations) => ({ attestations, steps: [] });
// A calendar's reply is a bare tree: a proof's bytes without its 65-byte header (magic, version, hash tag, digest).
const treeBytes = tree => writeOts(Buffer.alloc(32), tree).subarray(65);
const calendar = name => `https://${name}.calendar.opentimestamps.org`;
const HEIGHT = 900_123;

// Four pools: two promise to stamp, one fails, one names a calendar no one trusts. Afterwards the first calendar has
// reached Bitcoin (a sha256 step, then the block), the second has not, and the explorer answers with `merkleRoot`.
function network({ merkleRoot = msg => sha256(msg) } = {}) {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    sent.push({ url, method: init.method ?? 'GET', body: init.body && Buffer.from(init.body) });
    const pool = /^https:\/\/([a-z.]+)\/digest$/.exec(url)?.[1];
    if (pool === 'a.pool.opentimestamps.org') return new Response(treeBytes({ attestations: [], steps: [{ op: 'append', arg: Buffer.from('a1', 'hex'), next: leaf({ kind: 'pending', uri: calendar('alice') }) }] }));
    if (pool === 'b.pool.opentimestamps.org') return new Response(treeBytes({ attestations: [], steps: [{ op: 'append', arg: Buffer.from('b2', 'hex'), next: leaf({ kind: 'pending', uri: calendar('bob') }) }] }));
    if (pool === 'a.pool.eternitywall.com') return new Response('down', { status: 500 });
    if (pool) return new Response(treeBytes(leaf({ kind: 'pending', uri: 'https://calendar.example' })));
    const asked = /^(https:\/\/[a-z.]+)\/timestamp\/([0-9a-f]+)$/.exec(url);
    if (asked?.[1] === calendar('alice')) return new Response(treeBytes({ attestations: [], steps: [{ op: 'sha256', arg: null, next: leaf({ kind: 'bitcoin', height: HEIGHT }) }] }));
    if (asked) return new Response(null, { status: 404 });
    if (url.endsWith(`/block-height/${HEIGHT}`)) return new Response('00000000blockhash');
    if (url.endsWith('/block/00000000blockhash')) {
      const alice = sent.find(s => s.url.startsWith(`${calendar('alice')}/timestamp/`)).url.split('/').at(-1);
      return Response.json({ id: '00000000blockhash', timestamp: 1_796_400_000, merkle_root: Buffer.from(merkleRoot(Buffer.from(alice, 'hex'))).reverse().toString('hex') });
    }
    return new Response(null, { status: 404 });
  };
  return { fetchImpl, sent };
}

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-stamp-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = join(dir, 'runlogs-fixture.json');
  copyFileSync(join(fixtures, 'export-manifest.json'), manifest);
  return { manifest, proof: `${manifest}.ots`, run: (flag, net = network()) =>
    main(['fixture', flag, '--from', fixtures, '--manifest', manifest], { fetchImpl: net.fetchImpl, warn: () => {} }) };
}

test('--stamp writes a proof of the manifest bytes, sending only a salted hash, and a second --stamp changes nothing', async t => {
  const { manifest, proof, run } = setup(t), net = network(), digest = sha256(readFileSync(manifest));
  assert.deepEqual(await run('--stamp', net), [`${proof}: sent to 2 calendars; run --upgrade in a few hours for the Bitcoin block`]);
  const read = parseOts(readFileSync(proof));
  assert.ok(read.digest.equals(digest));
  assert.deepEqual(attestationsOf(digest, read.tree).map(a => a.uri), [calendar('alice'), calendar('bob')]);
  const posts = net.sent.filter(s => s.method === 'POST');
  assert.equal(posts.length, 4);
  assert.ok(posts.every(p => p.body.equals(posts[0].body) && !p.body.equals(digest)), 'every pool got the same salted hash, never the digest');
  const before = readFileSync(proof);
  assert.deepEqual(await run('--stamp'), [`${proof}: already stamped`]);
  assert.ok(readFileSync(proof).equals(before));
  assert.deepEqual(await run('--check'), [`${manifest}: matches a fresh export`]);
});

test('one answering calendar is not enough: no proof is written', async t => {
  const { proof, run } = setup(t), only = network();
  const fetchImpl = (url, init) => url.startsWith('https://b.pool') ? Promise.resolve(new Response('down', { status: 503 })) : only.fetchImpl(url, init);
  await assert.rejects(run('--stamp', { fetchImpl }), /1 calendars answered, 2 needed/);
  assert.ok(!existsSync(proof));
});

test('a manifest edited after stamping is refused by --stamp, --upgrade, --check and the export itself', async t => {
  const { manifest, proof, run } = setup(t);
  await run('--stamp');
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"no_action"', '"proposed"'));
  for (const flag of ['--stamp', '--upgrade', '--check']) await assert.rejects(run(flag), /changed after it was stamped/, flag);
  await assert.rejects(main(['fixture', '--from', fixtures, '--out', join(proof, '..', 'masked'), '--manifest', manifest]), /changed after it was stamped/);
  // A manifest deleted beside its proof is not quietly rewritten either: the fresh export must be what was stamped.
  writeFileSync(proof, writeOts(Buffer.alloc(32, 1), leaf({ kind: 'bitcoin', height: 1 })));
  rmSync(manifest);
  await assert.rejects(main(['fixture', '--from', fixtures, '--out', join(proof, '..', 'masked2'), '--manifest', manifest]), /changed after it was stamped/);
});

test('--stamp refuses a manifest that is not a fresh export of its logs, before any calendar is asked', async t => {
  const { manifest, proof, run } = setup(t), net = network();
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"no_action"', '"proposed"'));
  await assert.rejects(run('--stamp', net), /differs from a fresh export/);
  assert.equal(net.sent.length, 0);
  assert.ok(!existsSync(proof));
});

test('one pool sending the same calendar twice counts once, so no proof is written', async t => {
  const { proof, run } = setup(t), net = network();
  const fetchImpl = (url, init) => url.startsWith('https://b.pool') ? net.fetchImpl('https://a.pool.opentimestamps.org/digest', init) : net.fetchImpl(url, init);
  await assert.rejects(run('--stamp', { fetchImpl }), /1 calendars answered, 2 needed/);
  assert.ok(!existsSync(proof));
});

test('a calendar that is down does not cost the Bitcoin path another calendar sent', async t => {
  const { proof, run } = setup(t), net = network();
  await run('--stamp');
  const fetchImpl = (url, init) => url.startsWith(`${calendar('bob')}/timestamp/`) ? Promise.resolve(new Response('busy', { status: 503 })) : net.fetchImpl(url, init);
  assert.deepEqual(await run('--upgrade', { fetchImpl }), [`${proof}: in Bitcoin block ${HEIGHT}, mined 2026-12-04T16:00:00.000Z`]);
});

test('--upgrade adds the Bitcoin block once its merkle root matches, and refuses a proof that does not reach it', async t => {
  const { manifest, proof, run } = setup(t);
  await assert.rejects(run('--upgrade'), /does not exist; run --stamp first/);
  await run('--stamp');
  const stamped = readFileSync(proof);
  await assert.rejects(run('--upgrade', network({ merkleRoot: () => Buffer.alloc(32, 9) })), /does not reach block 900123's merkle root/);
  assert.ok(readFileSync(proof).equals(stamped), 'a refused upgrade leaves the proof as it was');

  assert.deepEqual(await run('--upgrade'), [`${proof}: in Bitcoin block ${HEIGHT}, mined 2026-12-04T16:00:00.000Z`]);
  const kinds = attestationsOf(sha256(readFileSync(manifest)), parseOts(readFileSync(proof)).tree).map(a => a.kind);
  assert.deepEqual(kinds.sort(), ['bitcoin', 'pending', 'pending']);
  assert.deepEqual(await run('--check'), [`${manifest}: matches a fresh export`]);
});

test('only one of --check, --stamp and --upgrade at a time', async () => {
  await assert.rejects(main(['fixture', '--stamp', '--upgrade']), /usage/);
});
