// The public incidents from alert to end, the first through each decision and then the second it offers, with the
// keyboard alone and an accessibility check of every screen on the way. Run with
//   node --import tsx tests/merchant-demo-journey-browser.mjs [address of a running build]
// where Playwright and Chrome are available; axe-core comes with the lint packages. With no address it checks the pages as this checkout makes them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { GET } from '../app/runs/merchant/route.ts';
import { GET as GET_SECOND } from '../app/runs/merchant/second/route.ts';

const require = createRequire(import.meta.url), { chromium } = require('playwright');
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'), html = await GET().text(), second = await GET_SECOND().text();
const served = process.argv[2], address = served ?? 'http://fictional.test/runs/merchant', after = new URL('/runs/merchant/second', address).href;
const APPROVE = 'Approve', REJECT = 'Reject', ACCOUNT = 'Simulated store. Recorded AI investigation. No real money moves. What is real?';
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function journey(size, width, height, colorScheme) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' }), asked = [], errors = [];
  let seen = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => asked.push(`${r.method()} ${r.url()}`));
  if (!served) await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: route.request().url() === after ? second : html }));
  await page.goto(address);
  if (served) for (const [url, body] of [[address, html], [after, second]]) assert.equal(await (await page.request.get(url)).text(), body, 'the build serves this checkout’s page');

  // Tab until the control has the focus, as a reader would, and see that the page shows where the focus is.
  const reach = async name => {
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(), { outlineStyle, outlineWidth } = getComputedStyle(e);
        return { name: e.textContent.trim(), marked: outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2, inView: r.bottom > 0 && r.top < innerHeight }; });
      if (at.name !== name) continue;
      assert.deepEqual(at, { name, marked: true, inView: true }, size);
      return;
    }
    assert.fail(`${size}: Tab never reaches “${name}”`);
  };
  const press = async name => { await reach(name); await page.keyboard.press('Enter'); };
  // Every rule axe has, on what is showing now.
  const accessible = async where => {
    const found = await page.evaluate(async source => {
      if (!window.axe) (0, eval)(source);
      return (await window.axe.run(document)).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(', ')}`);
    }, AXE);
    assert.deepEqual(found, [], `${size}: ${where}`);
  };
  const on = async (screen, heading) => {
    const now = await page.evaluate(() => ({ screen: [...document.querySelectorAll('[data-screen]')].filter(s => s.offsetHeight).map(s => s.dataset.screen).join(),
      heading: document.querySelector('[data-screen]:not([hidden]) h1').textContent, sideways: document.documentElement.scrollWidth > innerWidth }));
    assert.equal(now.screen, screen, size);
    assert.ok(now.heading.includes(heading), `${size}: ${now.heading}`);
    assert.equal(now.sideways, false, `${size}: ${screen}`);
    seen.push(screen);
    await accessible(screen);
  };
  const text = () => page.locator('[data-screen]:not([hidden])').innerText();

  // Every fold of a screen is reached and opened in turn, then checked with all of them open.
  const openAll = async (screen = 'answer', heading = 'of the drop is explained') => {
    for (const name of await page.locator(`[data-screen=${screen}] summary`).allTextContents()) await press(name);
    assert.equal(await page.locator(`[data-screen=${screen}] details:not([open])`).count(), 0, size);
    await on(screen, heading);
  };

  // The whole answer, a finding's evidence, the list of orders, then approval and 48 hours.
  await on('alert', 'down 26%');
  await press('See the exact figures');
  await accessible('the exact figures');
  await press('Find out why');
  await on('answer', 'About 24% of the drop is explained');
  await openAll();
  await press('See the evidence');
  assert.equal(await page.locator('.evidence-panel').isVisible(), true, size);
  await accessible('evidence');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'See the evidence', `${size}: closing gives the focus back`);
  await press('See the proposed fix');
  await on('decision', 'Mark 7 orders as paid?');
  await press('See the 7 orders');
  await accessible('the orders');
  await press(APPROVE);
  await on('approve', '7 orders are now marked as paid');
  await openAll('approve', '7 orders are now marked as paid');
  await press('Move the clock 48 hours forward');
  await on('later', 'revenue is back, but 59 more orders got stuck');
  assert.match(await text(), /₹6,46,277\s*Both days: paid, uncounted[\s\S]*connection to Razorpay is still not repaired/, size);
  await openAll('later', 'revenue is back, but 59 more orders got stuck');
  assert.match(await text(), /₹6,46,276\.87 for the 59 orders that got stuck/, size);
  await press(ACCOUNT);
  assert.equal(await page.getByText('The AI chose what to look up').isVisible(), true, size);
  await accessible('the account');

  // Again from the start, opening nothing, to rejection.
  await press('Start again');
  await on('alert', 'down 26%');
  assert.equal(await page.locator('.strip details').evaluate(d => d.open), false, `${size}: the disclosure folds back on the next screen`);
  await press('Find out why');
  await press('See the proposed fix');
  await press(REJECT);
  await on('reject', 'You rejected the fix, so nothing was changed');
  assert.match(await text(), /This incident is closed/, size);
  await openAll('reject', 'nothing was changed');

  // Every screen the page has was reached.
  const everyScreen = async () => assert.deepEqual([...new Set(seen)].sort(), (await page.locator('[data-screen]').evaluateAll(all => all.map(s => s.dataset.screen))).sort(), size);
  await everyScreen();

  // The second incident, which has nothing to decide.
  seen = [];
  await press('See the second incident');
  await page.waitForURL(after);
  await on('alert', 'down 34%');
  await press('Find out why');
  await on('answer', 'None of the drop is explained');
  await openAll();
  await press('See the recommendation');
  await on('decision', 'Change nothing and keep watching');
  await press('Move the clock 48 hours forward');
  await on('later', 'revenue is back, and no orders got stuck');
  assert.match(await text(), /Nothing in your store was changed[\s\S]*Built by mysticxrd/, size);
  await openAll('later', 'revenue is back, and no orders got stuck');
  assert.match(await text(), /Why fewer people visited[\s\S]*What the two incidents show[\s\S]*does not prove that a revenue drop is solved/, size);
  await press(ACCOUNT);
  assert.equal(await page.getByText('In both incidents, an AI chose what to look up').isVisible(), true, size);
  await accessible('the second account');
  await everyScreen();
  // The way back leads to the first one's alert.
  await press('Go to the first incident');
  await page.waitForURL(new URL('/runs/merchant', address).href);
  await on('alert', 'down 26%');

  // The visit read the two pages and sent nothing.
  assert.deepEqual(asked.filter(a => !a.endsWith('/favicon.ico')), [`GET ${address}`, `GET ${after}`, `GET ${address}`], size);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}: ok`);
}
await Promise.all([['laptop', 1280, 640, 'light'], ['laptop, dark', 1280, 640, 'dark'], ['phone', 390, 664, 'light'], ['small phone, dark', 320, 568, 'dark']].map(size => journey(...size)));
await browser.close();
