// Optional real-browser companion to the offline HTTP suite. Run with
// node tests/e1-audit-browser.mjs where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../scripts/e1-discovery.mjs';
import { auditQueue } from './fixtures/e1-audit.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = mkdtempSync(join(tmpdir(), 'audit-ui-')), folder = join(root, 'fixture');
let app, browser;
try {
  auditQueue(folder);
  app = await main(['fictional-audit', '--review', '--from', folder], { notesDir: root, commitmentsDir: root });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const external = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (new URL(url).origin === app.url) return route.continue();
    external.push(url);
    return route.abort();
  });
  const field = selector => page.locator(selector);
  const enter = selector => field(selector).press('Enter');
  async function visible(selector) {
    await field(selector).waitFor({ state: 'visible' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), selector);
  }
  await page.goto(app.url + '/1#order-12136');
  await visible('.impression > summary');
  await enter('.impression > summary');
  await field('input[value=no]').press('Space');
  await field('#impression').fill('Original assessment');
  await page.reload();
  assert.equal(await field('#impression').inputValue(), 'Original assessment');
  assert.equal(await field('.explorer').count(), 0);
  await enter('form.notes button');
  await visible('#observation');
  await field('#observation').fill('My observation');
  await field('#tab-2').press('Home');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.hash), '#orders');
  await page.keyboard.press('Enter');
  await visible('#orders');
  await enter('#orders a[href="#order-12136"]');
  await visible('#order-12136');
  await enter('#order-12136 a[href="#a1-e4"]');
  await visible('#a1-e4');
  await enter('#a1-e4 [data-pin]');
  const pin = await field('#pin').inputValue();
  assert.match(pin, /^[a-f0-9]{64}:4$/);
  await enter('#a1-e4 details:has(.order-links) > summary');
  await enter('#a1-e4 a[href="#order-12136"]');
  await enter('#order-12136 a[href="#a1-e6"]');
  await visible('#a1-e6');
  async function checkDraft() {
    await field('#tab-1').press('ArrowRight');
    await visible('#observation');
    assert.equal(await field('#observation').inputValue(), 'My observation');
    assert.equal(await field('#pin').inputValue(), pin);
  }
  await checkDraft();
  await page.route(app.url + '/1', route => route.fulfill({ status: 409, body: 'Save failed' }), { times: 1 });
  await enter('form.notes button');
  await page.getByText('Not saved.', { exact: false }).waitFor();
  await page.reload();
  await checkDraft();
  await enter('form.notes button');
  await page.waitForURL(app.url + '/2');
  await page.goto(app.url + '/1#a1-e4');
  await visible('#a1-e4 .pinned-by');
  assert.equal(await field('#pin').inputValue(), pin);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('390px audit passed. Keyboard navigation, draft, retry and pin verified. No external requests.');
} finally {
  await browser?.close();
  if (app) {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
  }
  rmSync(root, { recursive: true, force: true });
}
