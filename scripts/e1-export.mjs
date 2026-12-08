// Exports one batch of E1 run logs for publishing (ticket 29a): masked copies to outputs/e1-export/<batch>/ and the
// manifest to reports/e1/runlogs-<batch>.json, or nothing when anything private survives the mask. Provider keys are
// read only to be looked for in the output, never printed.
// Ticket 29b: the manifest holds no date; its time is an OpenTimestamps proof beside it, runlogs-<batch>.json.ots.
// Only the manifest's sha256, salted with a random nonce, leaves this machine. A manifest that no longer matches its
// proof is refused by every mode: it is restored from git, never re-stamped.
// Usage: npm run e1:export -- <batch> [--from <dir>] [--out <dir>] [--manifest <file>]
//   --check    re-export in memory and compare with the committed manifest and its proof, writing nothing
//   --stamp    check the manifest against a fresh export, then send its hash to the calendars and write its proof
//   --upgrade  add the Bitcoin block to the proof once the calendars have reached it
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseOts, sha256, stampDigest, upgradeProof } from '../db/ots.mjs';
import { exportBatch, writeExport } from '../e1/export.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'usage: npm run e1:export -- <batch> [--from dir] [--out dir] [--manifest file] [--check | --stamp | --upgrade]';

// Refuses manifest bytes its proof (if any) was not made for.
export function checkProof(manifestPath, manifest) {
  const proofPath = `${manifestPath}.ots`;
  if (existsSync(proofPath) && !parseOts(readFileSync(proofPath)).digest.equals(sha256(Buffer.from(manifest))))
    throw new Error(`${manifestPath} changed after it was stamped; restore it with git, never re-stamp a manifest`);
  return proofPath;
}
const readManifest = path => {
  if (!existsSync(path)) throw new Error(`${path} does not exist; export the batch first`);
  return readFileSync(path, 'utf8');
};

export async function main(argv, { fetchImpl = fetch, warn = console.warn, log = console.log } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    from: { type: 'string' }, out: { type: 'string' }, manifest: { type: 'string' },
    check: { type: 'boolean' }, stamp: { type: 'boolean' }, upgrade: { type: 'boolean' } } });
  const [batch] = positionals;
  if (positionals.length !== 1 || !/^[A-Za-z0-9._-]+$/.test(batch) || [values.check, values.stamp, values.upgrade].filter(Boolean).length > 1)
    throw new Error(USAGE);
  const manifestPath = resolve(values.manifest ?? join(root, 'reports/e1', `runlogs-${batch}.json`));

  if (values.upgrade) {
    const proofPath = checkProof(manifestPath, readManifest(manifestPath));
    if (!existsSync(proofPath)) throw new Error(`${proofPath} does not exist; run --stamp first`);
    const { proof, bitcoin } = await upgradeProof(readFileSync(proofPath), { fetchImpl, warn, log });
    // The nonce lives only in the proof: a torn rewrite would lose the stamp, so the new bytes replace it in one rename.
    if (proof) { writeFileSync(`${proofPath}.partial`, proof); renameSync(`${proofPath}.partial`, proofPath); }
    return [bitcoin ? `${proofPath}: in Bitcoin block ${bitcoin.height}, mined ${bitcoin.blockTimeUtc}` : `${proofPath}: not in Bitcoin yet`];
  }

  const result = exportBatch(resolve(values.from ?? join(root, 'outputs/e1-runlogs', batch)), {
    secrets: [process.env.NEBIUS_API_KEY, process.env.GEMINI_API_KEY], username: userInfo().username });
  if (result.batch !== batch) throw new Error(`export_refused: the logs belong to another batch than ${batch}`);
  // Both the committed bytes and a fresh export must be what was stamped: either can drift (a hand edit, or logs and
  // manifest edited together, or a manifest deleted beside its proof).
  if (existsSync(manifestPath)) checkProof(manifestPath, readFileSync(manifestPath, 'utf8'));
  const proofPath = checkProof(manifestPath, result.manifest);
  if (values.check || values.stamp) {
    if (readManifest(manifestPath) !== result.manifest) throw new Error(`${manifestPath} differs from a fresh export`);
    if (values.check) return [`${manifestPath}: matches a fresh export`];
    if (existsSync(proofPath)) return [`${proofPath}: already stamped`];
    const { proof, calendars } = await stampDigest(sha256(Buffer.from(result.manifest)), { fetchImpl, warn });
    writeFileSync(proofPath, proof, { flag: 'wx' });
    return [`${proofPath}: sent to ${calendars.length} calendars; run --upgrade in a few hours for the Bitcoin block`];
  }
  return writeExport(result, { out: resolve(values.out ?? join(root, 'outputs/e1-export', result.batch)), manifestPath });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    // Values already in the environment win; a key only in .env is still looked for.
    if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
    for (const line of await main(process.argv.slice(2))) console.log(line);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
