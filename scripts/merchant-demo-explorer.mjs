// Writes merchant-demo/explorer-client.json: the evidence panel's browser code (e1/merchant-explorer-client.mjs) as one
// string. The page puts it in its own script. The deployed Worker has no files to read it from, and a JSON import is
// bundled for it and read the same way in the tests.
// Usage: node scripts/merchant-demo-explorer.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const COPY = new URL('../merchant-demo/explorer-client.json', import.meta.url);
const read = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
export const drifted = () => read(COPY) !== text();
const text = () => `${JSON.stringify(read(new URL('../e1/merchant-explorer-client.mjs', import.meta.url)))}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--check')) writeFileSync(COPY, text());
  else if (drifted()) throw new Error('The page’s copy of the evidence panel has drifted: run node scripts/merchant-demo-explorer.mjs');
}
