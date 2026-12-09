// Ticket 32: rechecks every link in docs/credits.md over the network (spec section 11 decision 6: "the build rechecks
// every link on publish day"). It is run by hand, never by `npm test`, and prints one line per link: the HTTP status
// and, after a redirect, where it landed. A site that refuses automated fetches answers 403 or 429; read that page in
// a browser before calling the link dead. A row's "Checked on" date is edited by hand once its link is read.
// Usage: node scripts/e1-credits-links.mjs
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CREDITS = fileURLToPath(new URL('../docs/credits.md', import.meta.url));

// The table rows of credits Markdown: every `|` line but headers and separators, as trimmed cells.
export function creditRows(markdown) {
  return markdown.split('\n').filter(line => line.startsWith('|') && !/^\|\s*-/.test(line) && !line.startsWith('| Source |'))
    .map(line => line.slice(1, line.endsWith('|') ? -1 : undefined).split(' | ').map(cell => cell.trim()));
}

// Every distinct Markdown link target in the text, in order of first use.
export const creditLinks = markdown => [...new Set([...markdown.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map(m => m[1]))];

async function status(url) {
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000),
      headers: { 'user-agent': 'crosssignal-credits-check' } });
    await response.body?.cancel();
    return `${response.status}${response.url !== url ? ` → ${response.url}` : ''}`;
  } catch (error) {
    return `failed: ${error.cause?.code ?? error.name}`;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const links = creditLinks(readFileSync(CREDITS, 'utf8'));
  let bad = 0;
  for (let i = 0; i < links.length; i += 4) {
    const batch = links.slice(i, i + 4), answers = await Promise.all(batch.map(status));
    batch.forEach((url, j) => { if (!answers[j].startsWith('2')) bad += 1; console.log(`${answers[j]}  ${url}`); });
  }
  console.log(`${links.length} links, ${bad} not 2xx`);
  if (bad) process.exitCode = 1;
}
