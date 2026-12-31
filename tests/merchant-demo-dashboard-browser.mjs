// Optional real-browser companion to tests/merchant-demo-dashboard.test.mjs. Run with
//   node --import tsx tests/merchant-demo-dashboard-browser.mjs [folder for screenshots]
// where Playwright and Chrome are available; axe-core comes with the lint packages. CI does not run it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { GET } from '../app/runs/merchant/dashboard/route.ts';
import { readIncident } from '../merchant-demo/incident.mjs';
import { INCIDENTS } from '../scripts/merchant-demo-recorded.mjs';

const require = createRequire(import.meta.url), { chromium } = require('playwright'), AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const html = await GET().text(), shots = process.argv[2], stores = ['first', 'second'].map(name => readIncident(JSON.parse(readFileSync(INCIDENTS[name].file, 'utf8'))));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const SIZES = [[320, 568], [390, 664], [768, 1024], [1024, 768], [1280, 640], [1920, 1080]].flatMap(size => ['light', 'dark'].map(scheme => [...size, scheme]));

async function look(width, height, colorScheme) {
  const size = `${width} ${colorScheme}`, page = await browser.newPage({ viewport: { width, height }, colorScheme }), asked = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: html }); });
  await page.goto('http://fictional.test/runs/merchant/dashboard');
  await page.evaluate(() => document.fonts.ready);
  const fits = async where => assert.deepEqual(await page.evaluate(() => { const { top, bottom } = document.querySelector('.strip summary').getBoundingClientRect();
    return { sideways: document.documentElement.scrollWidth > innerWidth, notice: top >= 0 && bottom <= innerHeight }; }), { sideways: false, notice: true }, `${size}: ${where}`);
  const accessible = async where => assert.deepEqual(await page.evaluate(async source => { if (!window.axe) (0, eval)(source);
    return (await window.axe.run(document)).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target).join(', ')}`); }, AXE), [], `${size}: ${where}`);
  // The painted boxes, as shares of the chart's height or of the gap's width.
  const near = (drawn, wanted, where) => assert.ok(Math.abs(drawn - wanted) < 0.005, `${size}: ${where} is ${drawn}, not ${wanted}`);
  const tip = page.locator('.tip');

  for (const [n, { alert, gap, history: { days } }] of stores.entries()) {
    if (n) await page.getByRole('button', { name: 'Second store' }).click();
    const store = page.locator(`[data-store="${n}"]`), where = `store ${n + 1}`;
    assert.deepEqual(await page.locator('[data-store]').evaluateAll(all => all.map(s => s.offsetHeight > 0)), [n === 0, n === 1], `${size}: ${where} alone shows`);
    await fits(where);
    await accessible(where);
    if (shots) await page.screenshot({ path: join(shots, `${width}-${colorScheme}-${n + 1}.png`), fullPage: true });

    const drawn = await store.locator('.tube').evaluateAll(all => all.map(tube => { const box = tube.getBoundingClientRect();
      return Object.fromEntries([...tube.querySelectorAll('i')].map(i => { const r = i.getBoundingClientRect(), { borderTopWidth, borderBottomWidth } = getComputedStyle(i); return [i.className, { size: (r.height - parseFloat(borderTopWidth) - parseFloat(borderBottomWidth)) / box.height, middle: (box.bottom - (r.top + r.bottom) / 2) / box.height, top: (box.bottom - r.top) / box.height, bottom: (box.bottom - r.bottom) / box.height }]; })); }));
    const top = Number((await store.locator('.axis span').last().textContent()).replace(/[₹L]/g, '')) * 1e7;
    drawn.forEach((bar, i) => { near(bar.counted.size, days[i].revenue_paise / top, `${where} day ${i + 1} counted`); near(bar.before.middle, days[i].week_before.revenue_paise / top, `${where} day ${i + 1} a week earlier`); });
    // On the alert's day the parts stand on what was counted, one on another, and reach the week before.
    const { counted, uncounted, missing } = drawn[6];
    near(missing.size, gap.unexplained_paise / top, `${where} unexplained`);
    near(missing.top, alert.comparison_revenue_paise / top, `${where} the top of the gap`);
    if (uncounted) { near(uncounted.size, gap.explained_paise / top, `${where} not counted`); near(uncounted.bottom, counted.top, `${where} not counted stands on counted`); }
    near(missing.bottom, (uncounted ?? counted).top, `${where} unexplained stands on the rest`);
    const split = await store.locator('.split i').evaluateAll(all => all.map(i => i.getBoundingClientRect().width)), whole = split.reduce((a, b) => a + b);
    [gap.explained_paise, gap.unexplained_paise].filter(Boolean).forEach((paise, i) => near(split[i] / whole, paise / alert.gap_paise, `${where} part ${i + 1} of the gap`));

    // Every day is read by pointer and by keyboard, and its label is whole, inside the window and off the day it names.
    const day = store.locator('.day'), said = await day.evaluateAll(all => all.map(d => d.dataset.says));
    const reads = async (i, how) => { const box = await tip.boundingBox(), notice = await page.locator('.strip').boundingBox(), at = await day.nth(i).boundingBox(); assert.equal(await tip.textContent(), said[i], `${size}: ${where} day ${i + 1} by ${how}`);
      assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= notice.y + notice.height && box.y + box.height <= height && (box.y + box.height <= at.y || box.y >= at.y + at.height), `${size}: ${where} day ${i + 1} label is at ${JSON.stringify(box)}`); };
    await store.locator('.days').evaluate(e => e.scrollIntoView({ block: 'center' }));
    for (let i = 0; i < 7; i++) { await day.nth(i).hover(); await reads(i, 'pointer'); }
    await page.mouse.move(1, 1);
    assert.equal(await tip.isVisible(), false, `${size}: the label leaves with the pointer`);
    await day.first().focus();
    for (let i = 0; i < 7; i++) { if (i) await page.keyboard.press('Tab'); await reads(i, 'keyboard'); }
    if (shots && !n) await page.screenshot({ path: join(shots, `${width}-${colorScheme}-label.png`) });
    await page.keyboard.press('Escape');
    assert.equal(await tip.isVisible(), false, `${size}: Escape puts the label away`);

    // Tab brings a day that is out of the window into it, with its label.
    await page.setViewportSize({ width, height: 420 });
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('[data-pick="1"]').focus();
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    assert.deepEqual([await tip.isVisible(), await tip.textContent()], [true, said[0]], `${size}: ${where} label after Tab scrolls`);
    await page.setViewportSize({ width, height });
    // With the chart just under the notice there is no room above it.
    await page.mouse.move(1, 1);
    await store.locator('.days').evaluate(e => scrollBy(0, e.getBoundingClientRect().top - document.querySelector('.strip').offsetHeight - 10));
    await page.waitForTimeout(150);
    await day.nth(3).hover();
    await reads(3, 'pointer under the notice');
    // Every marked day has its date, however narrow the chart is.
    assert.deepEqual(await store.locator('.crossed > span').evaluateAll(all => all.map(s => getComputedStyle(s).visibility)), days.filter(d => d.crossed).map(() => 'visible'), size);
    await store.locator('summary').press('Enter');
    assert.equal(await store.locator('tbody tr').filter({ visible: true }).count(), 7, `${size}: ${where} table`);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await fits(`${where}, table open, at the bottom`);
    await accessible(`${where}, table open`);
  }
  await page.locator('.strip summary').click();
  await fits('the notice opened');
  await accessible('the notice opened');
  if (shots) await page.screenshot({ path: join(shots, `${width}-${colorScheme}-notice.png`) });
  // It folds when the focus leaves it, so it lies over nothing the reader is on.
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.locator('.strip details').getAttribute('open'), '', `${size}: the notice stays open while the focus is in it`);
  await page.locator('[data-pick="0"]').focus();
  assert.equal(await page.locator('.strip details').getAttribute('open'), null, `${size}: the notice folds`);
  // In the reader's own colours the bars are still there.
  await page.emulateMedia({ forcedColors: 'active' });
  assert.deepEqual(await page.locator('.tube .counted, .tube .uncounted').evaluateAll(all => all.filter(i => getComputedStyle(i).backgroundColor === getComputedStyle(document.body).backgroundColor).length), 0, `${size}: forced colours`);
  if (shots) await page.screenshot({ path: join(shots, `${width}-${colorScheme}-forced.png`) });
  assert.deepEqual([asked, errors], [['http://fictional.test/runs/merchant/dashboard'], []], size);
  await page.close();
  console.log(`${size}: ok`);
}
// Three windows at a time, so the checks do not crowd the computer.
const waiting = [...SIZES];
await Promise.all([0, 1, 2].map(async () => { while (waiting.length) await look(...waiting.shift()); }));
await browser.close();
