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
  const page = await browser.newPage({ viewport: { width, height }, colorScheme, reducedMotion: size === 'phone' ? 'reduce' : 'no-preference' }), asked = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: html }); });
  await page.goto('http://fictional.test/runs/merchant');
  const look = () => page.evaluate(() => {
    const strip = document.querySelector('.strip').getBoundingClientRect();
    return { screens: [...document.querySelectorAll('[data-screen]')].filter(s => s.offsetHeight).map(s => s.dataset.screen),
      disclosed: strip.top >= 0 && strip.bottom <= innerHeight, moving: getComputedStyle(document.querySelector('[data-screen]:not([hidden])')).animationName !== 'none', sideways: document.documentElement.scrollWidth > innerWidth, focus: document.activeElement.textContent.trim() };
  });
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-${name}.png`) }); };
  const alert = { screens: ['alert'], disclosed: true, sideways: false };
  assert.partialDeepStrictEqual(await look(), alert, size);
  await shot('alert');
  const go = (to, press) => { const button = page.locator(`[data-screen]:not([hidden]) [data-go=${to}]`); return press ? button.press('Enter') : button.click(); };
  const check = (n, name) => ({ ...alert, screens: [`check-${n}`], focus: `Replay · check ${n} of 5 ${name}` });
  const findings = { ...alert, screens: ['findings'], focus: 'What was found' };
  const seen = async (want, where) => assert.partialDeepStrictEqual(await look(), want, `${size}: ${where}`);
  // Forward by keyboard. It arrives with a short movement, unless the reader asked for less.
  await go('check-1', true);
  assert.equal((await look()).moving, size !== 'phone', size);
  await seen(check(1, 'Store orders against Razorpay payments'), 'first check');
  await page.waitForFunction(() => !document.getAnimations().length);
  await shot('check');
  await go('check-2', true);
  await seen(check(2, 'Payments taken by Razorpay'), 'next');
  await go('check-1');
  await seen(check(1, 'Store orders against Razorpay payments'), 'previous');
  await go('findings');
  await seen(findings, 'skipped');
  const amounts = await page.locator('[data-screen=findings] .figures b').evaluateAll(all => all.map(b => [b.textContent, getComputedStyle(b).fontSize, b.getBoundingClientRect().bottom <= innerHeight]));
  assert.deepEqual(amounts, [['₹27,247.47', '26px', true], ['₹87,993.81', '26px', true]], `${size}: both parts of the gap, as large as each other and seen without scrolling`);
  await shot('findings');
  // The decision card: nothing is prepared for this incident yet, so neither choice can be pressed.
  await go('decision', true);
  await seen({ ...alert, screens: ['decision'], focus: 'The proposed fix' }, 'the decision card');
  await shot('decision');
  await page.locator('summary').press('Enter');
  assert.equal(await page.locator('[data-screen=decision] details li').filter({ visible: true }).count(), 7, `${size}: the orders are listed`);
  assert.equal((await look()).sideways, false);
  assert.deepEqual(await page.locator('[data-decide]').evaluateAll(all => all.map(b => [b.textContent, b.disabled])), [['Approve (simulated store)', true], ['Reject (simulated store)', true]], size);
  if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-decision-full.png`), fullPage: true });
  await go('findings');
  await seen(findings, 'back from the decision card');
  await page.goBack();
  await page.goBack();
  // The browser's own Back and Forward move between screens and never leave the demo.
  await page.goBack();
  await seen(check(1, 'Store orders against Razorpay payments'), 'browser Back');
  await page.goForward();
  await seen(findings, 'browser Forward');
  assert.equal(asked.length, 1, 'moving between screens asked the server for something');
  // Refreshed from the end of the longer screen, where a browser would put the reader back.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.reload();
  assert.partialDeepStrictEqual(await look(), alert, `${size}: a refresh starts again`);
  await page.goBack();
  await seen(check(1, 'Store orders against Razorpay payments'), 'browser Back after a refresh');
  // History outlives a new version of the page, so it can name a screen that is gone.
  await page.evaluate(() => { history.replaceState('check-9', ''); history.pushState('findings', ''); });
  await page.goBack();
  await seen({ ...alert, focus: 'Your store’s revenue is down 25.72%' }, 'a screen that is gone');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}: ok`);
}
await browser.close();
