// Ticket 32: docs/credits.md lists every public source E1 uses. Every row is whole; every doc fixture a tool is held
// to is credited; every host the E1 code names is credited or is no source; each Razorpay issue links the account
// that filed it; the GA4 row carries its licence; the README and the /e1 page both link the credits.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { creditLinks, creditRows } from '../scripts/e1-credits-links.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(join(repo, path), 'utf8');
const credits = read('docs/credits.md');
const rows = creditRows(credits);

// Hosts the code names that are no outside source: this repository's own files, example domains, the local machine.
const NOT_SOURCES = [/^raw\.githubusercontent\.com$/, /\.example$/, /^127\.0\.0\.1$/, /^localhost$/];

function files(dir) {
  return readdirSync(join(repo, dir)).flatMap(name => {
    const path = `${dir}/${name}`;
    return statSync(join(repo, path)).isDirectory() ? files(path) : [path];
  });
}

test('every row has five cells, a kind of use, an https link and the date it was read', () => {
  assert.ok(rows.length >= 30, `only ${rows.length} rows`);
  for (const row of rows) {
    assert.equal(row.length, 5, `not five cells: ${row.join(' | ')}`);
    const [source, took, kind, link, checked] = row;
    assert.ok(source && took, `empty source or use: ${source}`);
    assert.match(kind, /^(data|direct|adapted|followed|used)\b/, `${source}: unknown kind "${kind}"`);
    assert.ok(creditLinks(link).some(url => url.startsWith('https://')), `${source}: no https link`);
    assert.match(checked, /^\d{4}-\d{2}-\d{2}$/, `${source}: no date`);
  }
});

test('every doc fixture the tools are held to is credited', () => {
  const fixtures = readdirSync(join(repo, 'tests/fixtures')).filter(name => name.endsWith('-docs.json'));
  assert.deepEqual(fixtures.sort(), ['ga4-docs.json', 'github-docs.json', 'razorpay-docs.json', 'woocommerce-docs.json']);
  for (const name of fixtures) assert.ok(credits.includes(`(../tests/fixtures/${name})`), `${name} is not linked`);
});

test('every host the E1 code names is credited or is no outside source', () => {
  const code = [...files('e1'), 'db/ots.mjs', ...readdirSync(join(repo, 'scripts')).filter(n => n.startsWith('e1-')).map(n => `scripts/${n}`)];
  const hosts = new Set(code.flatMap(path => [...read(path).matchAll(/https?:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,}|127\.0\.0\.1)/g)].map(m => m[1])));
  // The scan finds the known ones, so an empty result can't pass for full coverage.
  for (const known of ['a.pool.opentimestamps.org', 'a.pool.eternitywall.com', 'ots.btc.catallaxy.com', 'blockstream.info',
    'mempool.space', 'tokenfactory.nebius.com', 'razorpay.com', 'github.com']) assert.ok(hosts.has(known), `scan missed ${known}`);
  const uncredited = [...hosts].filter(host => !NOT_SOURCES.some(re => re.test(host)))
    .filter(host => !credits.includes(host.split('.').slice(-2).join('.')));
  assert.deepEqual(uncredited, [], `credit these hosts in docs/credits.md: ${uncredited.join(', ')}`);
});

test('each Razorpay issue links its own report and the account that filed it', () => {
  for (const [issue, account] of [[670, 'terminalstate'], [664, 'jasuuucreates']]) {
    const row = rows.find(r => r[0].includes(`issue #${issue}`));
    assert.ok(row, `no row for #${issue}`);
    assert.ok(row[0].includes(`(https://github.com/${account})`), `#${issue} does not link ${account}`);
    assert.ok(row[3].includes(`(https://github.com/razorpay/razorpay-woocommerce/issues/${issue})`));
  }
});

test('the GA4 row names the dataset and its licence', () => {
  const row = rows.find(r => r[0].includes('ga4_obfuscated_sample_ecommerce'));
  assert.ok(row && row[0].includes('CC BY 4.0') && row[2].startsWith('data'));
});

test('the README and the /e1 page both link the credits', () => {
  assert.ok(read('README.md').includes('[docs/credits.md](docs/credits.md)'));
  assert.ok(read('public/e1/index.html').includes('docs/credits.md">credits</a>'));
});
