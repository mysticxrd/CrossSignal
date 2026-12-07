// Exports one batch of E1 run logs for publishing (ticket 29a): masked copies to outputs/e1-export/<batch>/ and the
// manifest to reports/e1/runlogs-<batch>.json, or nothing when anything private survives the mask. Provider keys are
// read only to be looked for in the output, never printed.
// Ticket 29b: the manifest holds no date; its time is an OpenTimestamps proof beside it, runlogs-<batch>.json.ots.
// Only the manifest's sha256, salted with a random nonce, leaves this machine.
// Usage: npm run e1:export -- <batch> [--from <dir>] [--out <dir>] [--manifest <file>]
//   --check    re-export in memory and compare with the committed manifest and its proof, writing nothing
//   --stamp    send the committed manifest's hash to the OpenTimestamps calendars and write its proof
//   --upgrade  add the Bitcoin block to the proof once the calendars have reached it
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseOts, sha256, stampDigest, upgradeProof } from '../db/ots.mjs';
import { exportBatch, writeExport } from '../e1/export.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const USAGE = 'usage: npm run e1:export -- <batch> [--from dir] [--out dir] [--manifest file] [--check | --stamp | --upgrade]';

// The manifest's bytes, refused when its proof (if any) was made for other bytes.
function stampedManifest(manifestPath) {
  if (!existsSync(manifestPath)) throw new Error(`${manifestPath} does not exist; export the batch first`);
  const bytes = readFileSync(manifestPath), proofPath = `${manifestPath}.ots`;
  if (existsSync(proofPath) && !parseOts(readFileSync(proofPath)).digest.equals(sha256(bytes)))
    throw new Error(`${manifestPath} changed after it was stamped; restore it with git, never re-stamp a manifest`);
  return { bytes, proofPath };
}

export async function main(argv, { fetchImpl = fetch, warn = console.warn } = {}) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    from: { type: 'string' }, out: { type: 'string' }, manifest: { type: 'string' },
    check: { type: 'boolean' }, stamp: { type: 'boolean' }, upgrade: { type: 'boolean' } } });
  const [batch] = positionals;
  if (positionals.length !== 1 || !/^[A-Za-z0-9._-]+$/.test(batch) || [values.check, values.stamp, values.upgrade].filter(Boolean).length > 1)
    throw new Error(USAGE);
  const manifestPath = resolve(values.manifest ?? join(root, 'reports/e1', `runlogs-${batch}.json`));

  if (values.stamp) {
    const { bytes, proofPath } = stampedManifest(manifestPath);
    if (existsSync(proofPath)) return [`${proofPath}: already stamped`];
    const { proof, calendars } = await stampDigest(sha256(bytes), { fetchImpl, nonce: randomBytes(16), warn });
    writeFileSync(proofPath, proof, { flag: 'wx' });
    return [`${proofPath}: sent to ${calendars.length} calendars; run --upgrade in a few hours for the Bitcoin block`];
  }
  if (values.upgrade) {
    const { proofPath } = stampedManifest(manifestPath);
    if (!existsSync(proofPath)) throw new Error(`${proofPath} does not exist; run --stamp first`);
    const { proof, bitcoin } = await upgradeProof(readFileSync(proofPath), { fetchImpl, warn, log: warn });
    if (proof) writeFileSync(proofPath, proof);
    return [bitcoin ? `${proofPath}: in Bitcoin block ${bitcoin.height}, mined ${bitcoin.blockTimeUtc}` : `${proofPath}: not in Bitcoin yet`];
  }

  const result = exportBatch(resolve(values.from ?? join(root, 'outputs/e1-runlogs', batch)), {
    secrets: [process.env.NEBIUS_API_KEY, process.env.GEMINI_API_KEY], username: userInfo().username });
  if (result.batch !== batch) throw new Error(`export_refused: the logs belong to another batch than ${batch}`);
  if (values.check) {
    const { bytes } = stampedManifest(manifestPath);
    if (bytes.toString('utf8') !== result.manifest) throw new Error(`${manifestPath} differs from a fresh export`);
    return [`${manifestPath}: matches a fresh export`];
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
