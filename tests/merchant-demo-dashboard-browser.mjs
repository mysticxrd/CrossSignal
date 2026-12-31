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
  // Tab until the button is reached, which must be marked and in the window, as a person with no pointer would.
  const press = async name => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(), { outlineStyle, outlineWidth } = getComputedStyle(e);
        return { name: e.tagName === 'BUTTON' ? e.innerText.replace(/\s+/g, ' ') : '', marked: outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2, inView: r.top >= document.querySelector('.strip').getBoundingClientRect().bottom - 1 && r.bottom <= innerHeight }; });
      if (!at.name.startsWith(name)) continue;
      assert.deepEqual({ ...at, name }, { name, marked: true, inView: true }, size);
      return page.keyboard.press('Enter');
    }
    assert.fail(`${size}: Tab never reaches “${name}”`);
  };
  // What a press leads to: a heading that takes the focus, in the window, or a change read out while the focus stays.
  const led = async (to, how) => {
    const now = await page.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(); return { focus: e.innerText.replace(/\s+/g, ' '), tag: e.tagName, news: document.querySelector('[role=status]').textContent, inView: r.top >= document.querySelector('.strip').getBoundingClientRect().bottom - 1 && r.bottom <= innerHeight }; });
    assert.equal(now.inView, true, `${size}: ${to} is in view`);
    if (how === 'heading') assert.deepEqual([now.focus, now.news, /^H[12]$/.test(now.tag)], [to, '', true], size); else assert.deepEqual([now.news, now.tag], [to, 'BUTTON'], size);
    await fits(to);
    await accessible(to);
  };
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

    const drawn = await store.locator('.tube').filter({ visible: true }).evaluateAll(all => all.map(tube => { const box = tube.getBoundingClientRect();
      return Object.fromEntries([...tube.querySelectorAll('i')].map(i => { const r = i.getBoundingClientRect(), { borderTopWidth, borderBottomWidth } = getComputedStyle(i); return [i.className, { size: (r.height - parseFloat(borderTopWidth) - parseFloat(borderBottomWidth)) / box.height, middle: (box.bottom - (r.top + r.bottom) / 2) / box.height, top: (box.bottom - r.top) / box.height, bottom: (box.bottom - r.bottom) / box.height }]; })); }));
    const top = Number((await store.locator('.axis span').last().textContent()).replace(/[₹L]/g, '')) * 1e7;
    drawn.forEach((bar, i) => { near(bar.counted.size, days[i].revenue_paise / top, `${where} day ${i + 1} counted`); near(bar.before.middle, days[i].week_before.revenue_paise / top, `${where} day ${i + 1} a week earlier`); });
    // On the alert's day the parts stand on what was counted, one on another, and reach the week before.
    const { counted, uncounted, missing } = drawn[6];
    near(missing.size, gap.unexplained_paise / top, `${where} unexplained`);
    near(missing.top, alert.comparison_revenue_paise / top, `${where} the top of the gap`);
    if (uncounted) { near(uncounted.size, gap.explained_paise / top, `${where} not counted`); near(uncounted.bottom, counted.top, `${where} not counted stands on counted`); }
    near(missing.bottom, (uncounted ?? counted).top, `${where} unexplained stands on the rest`);
    const split = await store.locator('.split i').filter({ visible: true }).evaluateAll(all => all.map(i => i.getBoundingClientRect().width)), whole = split.reduce((a, b) => a + b);
    [gap.explained_paise, gap.unexplained_paise].filter(Boolean).forEach((paise, i) => near(split[i] / whole, paise / alert.gap_paise, `${where} part ${i + 1} of the gap`));

    // Every day is read by pointer and by keyboard, and its label is whole, inside the window and off the day it names.
    const day = store.locator('.day').filter({ visible: true }), said = await day.evaluateAll(all => all.map(d => d.dataset.says));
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
    await store.locator('.card button').filter({ visible: true }).last().focus();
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
    assert.deepEqual(await store.locator('.crossed > span').filter({ visible: true }).evaluateAll(all => all.map(s => getComputedStyle(s).visibility)), days.filter(d => d.crossed).map(() => 'visible'), size);
    await store.locator('summary').press('Enter');
    assert.equal(await store.locator('.scroll tbody tr').filter({ visible: true }).count(), 7, `${size}: ${where} table`);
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
  await page.emulateMedia({ forcedColors: 'none' });

  // The whole journey by keyboard, from a fresh page. Each store keeps its own decision and time.
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  const snap = async name => { if (shots) await page.screenshot({ path: join(shots, `${width}-${colorScheme}-${name}.png`), fullPage: true }); };
  const later = page.locator('[data-store="0"] .when button').last(), shows = async q => page.locator(`[data-store="0"] ${q}`).filter({ visible: true }).count();
  assert.equal(await later.isDisabled(), true, `${size}: 48 hours later waits for a decision`);
  await press('Reject');
  await led('You rejected the fix, so nothing was changed', 'heading');
  await snap('rejected');
  assert.equal(await later.isDisabled(), true, `${size}: a closed incident has no later`);
  await press('Start again');
  await led('Mark 7 orders as paid?', 'heading');
  await press('Approve');
  await led('Approve these 7 orders, worth ₹27,247?', 'heading');
  await press('Go back');
  await press('Approve');
  await press('Yes, mark 7 orders as paid');
  await led('7 orders are now marked as paid', 'heading');
  await snap('approved');
  assert.deepEqual([await shows('.day'), await shows('.tube .corrected'), await shows('.tube .uncounted')], [7, 1, 0], size);
  await press('See 48 hours later');
  await led('59 paid orders are stuck', 'heading');
  await snap('later');
  const { days: after } = stores[0].branches.approve, scale = Number((await page.locator('[data-store="0"] .axis span').last().textContent()).replace(/[₹L]/g, '')) * 1e7;
  const bars = await page.locator('[data-store="0"] .tube').filter({ visible: true }).evaluateAll(all => all.slice(7).map(tube => [...tube.querySelectorAll('.counted,.uncounted')].map(i => i.getBoundingClientRect().height / tube.getBoundingClientRect().height)));
  after.forEach((d, i) => { near(bars[i][0], d.revenue_paise / scale, `later day ${i + 1} counted`); near(bars[i][1], d.stuck.paise / scale, `later day ${i + 1} stuck`); });
  // No mark lies over a neighbour's bar.
  assert.deepEqual(await page.locator('[data-store="0"] .tube em').filter({ visible: true }).evaluateAll(all => all.flatMap(em => { const a = em.getBoundingClientRect();
    return [...document.querySelectorAll('[data-store="0"] .tube i')].filter(i => { const b = i.getBoundingClientRect(); return !em.parentElement.contains(i) && b.height && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1; }).map(i => `${em.textContent} over ${i.className}`); })), [], size);
  await press('Second store');
  await led('Second store: Store revenue is down 34%', 'news');
  await press('48 hours later');
  await led('Second store: No paid orders are stuck, and revenue is back', 'news');
  await snap('second-later');
  await press('First store');
  await led('First store: 59 paid orders are stuck', 'news');
  await press('At the alert');
  await led('First store: Store revenue is down 26%', 'news');
  assert.equal(await page.getByRole('heading', { name: '7 orders are now marked as paid' }).isVisible(), true, `${size}: the decision is kept`);
  await press('Second store');
  await led('Second store: No paid orders are stuck, and revenue is back', 'news');
  await press('First store');
  await press('Start again');
  await led('Mark 7 orders as paid?', 'heading');
  // The second click of a double click does not answer the question the first one asked.
  await page.getByRole('button', { name: 'Approve', exact: true }).dblclick();
  assert.equal(await page.getByRole('heading', { name: 'Approve these 7 orders, worth ₹27,247?' }).isVisible(), true, size);
  assert.deepEqual([asked, errors], [Array(2).fill('http://fictional.test/runs/merchant/dashboard'), []], size);
  await page.close();
  console.log(`${size}: ok`);
}
// Three windows at a time, so the checks do not crowd the computer.
const waiting = [...SIZES];
await Promise.all([0, 1, 2].map(async () => { while (waiting.length) await look(...waiting.shift()); }));
await browser.close();
