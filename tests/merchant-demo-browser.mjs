// Optional real-browser companion to tests/merchant-demo-page.test.mjs. Run with
//   node --import tsx tests/merchant-demo-browser.mjs [folder for screenshots]
// where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { GET } from '../app/runs/merchant/route.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const html = await GET().text(), shots = process.argv[2];
const browser = await chromium.launch({ channel: 'chrome', headless: true });

for (const [size, width, height, colorScheme] of [['laptop', 1280, 640, 'light'], ['phone', 390, 664, 'light'], ['small phone', 320, 568, 'dark']]) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme }), asked = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: html }); });
  await page.goto('http://fictional.test/runs/merchant');
  const look = () => page.evaluate(() => {
    const strip = document.querySelector('.strip').getBoundingClientRect();
    return { screens: [...document.querySelectorAll('[data-screen]')].filter(s => s.offsetHeight).map(s => s.dataset.screen),
      disclosed: strip.top >= 0 && strip.bottom <= innerHeight, sideways: document.documentElement.scrollWidth > innerWidth, focus: document.activeElement.textContent };
  });
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-${name}.png`) }); };
  const alert = { screens: ['alert'], disclosed: true, sideways: false };
  assert.partialDeepStrictEqual(await look(), alert, size);
  await shot('alert');
  await page.locator('[data-go=investigation]').press('Enter');
  assert.deepEqual(await look(), { ...alert, screens: ['investigation'], focus: 'What was checked' }, size);
  await shot('investigation');
  await page.locator('[data-go=alert]').click();
  assert.deepEqual(await look(), { ...alert, focus: 'Your store’s revenue is down 32%' }, size);
  await page.locator('[data-go=investigation]').click();
  assert.equal(asked.length, 1, 'moving between screens asked the server for something');
  // Refreshed from the end of the longer screen, where a browser would put the reader back.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.reload();
  assert.partialDeepStrictEqual(await look(), alert, `${size}: a refresh starts again`);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}: ok`);
}
await browser.close();
