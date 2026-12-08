// Timestamps the committed replay recordings with OpenTimestamps, so anyone can check that a recording has not changed
// since a Bitcoin block without trusting this repository or its author. Only each file's sha256, salted with a random
// nonce, leaves this machine. Writes db/replays/<runId>.json.ots (the proof) and db/replays/stamps.json (what the
// replay page shows). A recording that no longer matches its proof is reported, never quietly re-stamped.
// Usage: node scripts/stamp-replays.mjs             stamp every recording that has no proof
//        node scripts/stamp-replays.mjs --upgrade   add Bitcoin attestations to proofs the calendars have committed
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { parseOts, sha256, stampDigest, upgradeProof } from '../db/ots.mjs';

const dir = fileURLToPath(new URL('../db/replays/', import.meta.url));
const SUMMARY = join(dir, 'stamps.json');
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const summary = existsSync(SUMMARY) ? JSON.parse(readFileSync(SUMMARY, 'utf8')) : {};
const save = () => writeFileSync(SUMMARY, json(Object.fromEntries(Object.entries(summary).sort())));

async function stamp(runId, digest) {
  const { proof, calendars } = await stampDigest(digest, { warn: line => console.warn(`${runId}: ${line}`) })
    .catch(error => { throw new Error(`${runId}: ${error.message}`); });
  writeFileSync(join(dir, `${runId}.json.ots`), proof, { flag: 'wx' });
  summary[runId] = { sha256: digest.toString('hex'), submittedAtUtc: new Date().toISOString(), calendars, bitcoin: null };
  save();
  console.log(`${runId}: sent to ${calendars.length} calendars; run --upgrade in a few hours for the Bitcoin block`);
}

async function upgrade(runId, proofFile) {
  const { proof, bitcoin } = await upgradeProof(readFileSync(proofFile), { warn: line => console.warn(`${runId}: ${line}`),
    log: line => console.log(`${runId}: ${line}`) }).catch(error => { throw new Error(`${runId}: ${error.message}`); });
  // The nonce lives only in the proof, so the new bytes replace it in one rename, never a torn rewrite.
  if (proof) { writeFileSync(`${proofFile}.partial`, proof); renameSync(`${proofFile}.partial`, proofFile); }
  if (bitcoin) {
    summary[runId] = { ...summary[runId], bitcoin };
    save();
    console.log(`${runId}: in Bitcoin block ${bitcoin.height}, mined ${bitcoin.blockTimeUtc}`);
  }
}

const upgrading = process.argv.includes('--upgrade');
for (const name of readdirSync(dir).filter(file => /^r_[0-9a-f]{12}\.json$/.test(file)).sort()) {
  const runId = name.slice(0, -'.json'.length), proofFile = join(dir, `${name}.ots`);
  const digest = sha256(readFileSync(join(dir, name)));
  if (!existsSync(proofFile)) {
    if (upgrading) console.log(`${runId}: has no proof yet; run without --upgrade first`);
    else await stamp(runId, digest);
    continue;
  }
  const proof = parseOts(readFileSync(proofFile));
  requireThat(proof.digest.equals(digest), `${runId}: the recording changed after it was stamped. Restore it with git, or `
    + `delete ${name}.ots to stamp the new bytes; the new proof will carry today's date.`);
  requireThat(summary[runId]?.sha256 === digest.toString('hex'), `${runId}: stamps.json does not describe its proof`);
  if (upgrading && !summary[runId].bitcoin) await upgrade(runId, proofFile);
  else if (!upgrading) console.log(`${runId}: already stamped`);
}
