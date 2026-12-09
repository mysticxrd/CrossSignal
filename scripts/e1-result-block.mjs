// Ticket 31a: writes the E1 result block into README.md between its markers, from committed files only: the
// pre-registration and its hash, reports/e1/scoreboard.json, every reports/e1/results-*.json (ticket 31b) and
// e1/ledger-corrections.jsonl. `--check` renders again and fails, naming the first line that differs, when the README
// does not hold exactly that block; `npm run lint` runs it, so a hand-edited number fails CI.
// Usage: node scripts/e1-result-block.mjs [--check] [--readme <file>]
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { firstDifference, renderResultBlock, replaceBlock } from '../e1/result-block.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// Every input the block is a function of, read from the checkout at `at`.
export function committedInputs(at = root) {
  const read = path => readFileSync(join(at, path), 'utf8');
  const hashLine = read('e1/preregistration.sha256');
  const results = readdirSync(join(at, 'reports/e1')).filter(f => /^results-[\w.-]+\.json$/.test(f)).sort()
    .map(f => JSON.parse(read(`reports/e1/${f}`)));
  return {
    prereg: JSON.parse(read('e1/preregistration.json')),
    preregHash: hashLine.slice(0, 64),
    scoreboard: JSON.parse(read('reports/e1/scoreboard.json')),
    results,
    corrections: read('e1/ledger-corrections.jsonl').split('\n').filter(Boolean).map(line => JSON.parse(line)),
  };
}

export function main(argv, { inputs = committedInputs(), log = console.log } = {}) {
  const { values } = parseArgs({ args: argv, options: { check: { type: 'boolean' }, readme: { type: 'string' } } });
  const readmePath = resolve(values.readme ?? join(root, 'README.md'));
  const readme = readFileSync(readmePath, 'utf8');
  const expected = replaceBlock(readme, renderResultBlock(inputs));
  if (values.check) {
    const diff = firstDifference(readme, expected);
    if (diff) {
      throw new Error(`${readmePath} line ${diff.line} is not what the result block generates; run node scripts/e1-result-block.mjs\n`
        + `  README:    ${JSON.stringify(diff.actual)}\n  generated: ${JSON.stringify(diff.expected)}`);
    }
    log('E1 result block matches.');
  } else {
    if (expected !== readme) writeFileSync(readmePath, expected);
    log(`${readmePath}: ${expected === readme ? 'unchanged' : 'result block written'}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
