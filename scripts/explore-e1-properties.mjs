// Ticket 25b: searches new seeds for the E1 property tests (tests/helpers/e1-property.mjs), offline, with no model
// call. `node scripts/explore-e1-properties.mjs [--runs 50] [--seed <n>]` runs that many generated executions from
// a random seed (or the one given) and, on a failure, shrinks it and appends its seed, path and broken invariant to
// tests/fixtures/e1-property-seeds.json's `failures`, which `npm test` then replays until the bug is fixed.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { runScenario, scenarioArb } from '../tests/helpers/e1-property.mjs';

const SEEDS = fileURLToPath(new URL('../tests/fixtures/e1-property-seeds.json', import.meta.url));
const flag = name => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? Number(process.argv[at + 1]) : undefined;
};
const runs = flag('runs') ?? 50;
const seed = flag('seed') ?? (Date.now() ^ (Math.random() * 0x7fffffff)) | 0;
if (!Number.isInteger(runs) || runs < 1 || !Number.isInteger(seed)) throw new Error('usage: explore-e1-properties.mjs [--runs <n>] [--seed <n>]');

let done = 0;
const property = fc.asyncProperty(scenarioArb, async scenario => {
  await runScenario(scenario);
  done += 1;
  if (done % 10 === 0) process.stdout.write(`${done} executions\n`);
});
const out = await fc.check(property, { seed, numRuns: runs });
if (!out.failed) {
  process.stdout.write(`seed ${seed}: ${runs} executions kept every invariant\n`);
} else {
  const invariant = String(out.errorInstance?.message ?? out.errorInstance).split('\n')[0];
  const file = JSON.parse(readFileSync(SEEDS, 'utf8'));
  file.failures.push({ seed: out.seed, path: out.counterexamplePath, invariant, found: new Date().toISOString().slice(0, 10) });
  writeFileSync(SEEDS, `${JSON.stringify(file, null, 2)}\n`);
  process.stdout.write(`seed ${out.seed} path ${out.counterexamplePath}: ${invariant}\n${JSON.stringify(out.counterexample)}\nadded to ${SEEDS}\n`);
  process.exitCode = 1;
}
