// Optional real-browser companion to tests/merchant-demo-page.test.mjs. Run with
//   node --import tsx tests/merchant-demo-browser.mjs [folder for screenshots]
// where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GET } from '../app/runs/merchant/route.ts';
import { GET as GET_SECOND } from '../app/runs/merchant/second/route.ts';
import { readIncident } from '../merchant-demo/incident.mjs';
import { demoHtml } from '../merchant-demo/page.mjs';
import { EXAMPLE } from '../scripts/merchant-demo-example.mjs';
import { INCIDENTS } from '../scripts/merchant-demo-recorded.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const html = await GET().text(), second = await GET_SECOND().text(), shots = process.argv[2];
// How deciding behaves in every order of clicks is tried on the handwritten example, and on a version of it whose fix changed
// only four of the six orders. The public incident's own results are looked at once each.
const example = (edit = () => {}) => { const raw = JSON.parse(readFileSync(EXAMPLE, 'utf8')); edit(raw); return demoHtml(readIncident(raw)); };
const whole = example(), partly = example(raw => { raw.branches.approve.applied.length = 4; });
// What the first incident's drawings are to scale with.
const { proposal, branches: { approve } } = JSON.parse(readFileSync(INCIDENTS.first.file, 'utf8'));
const toScale = (drawn, amounts, where) => { assert.equal(drawn.length, amounts.length, where);
  drawn.forEach((size, i) => assert.ok(Math.abs(size / Math.max(...drawn) - amounts[i] / Math.max(...amounts)) < 0.005, `${where}: ${drawn} for ${amounts}`)); };
// The word "Usual" never stands on the 3px line it names.
const clearOfLine = async (page, where) => { const [word, line] = await page.locator('[data-screen=later]').evaluate(screen => ['.day span', '.usual'].map(s => { const { top, bottom } = screen.querySelector(s).getBoundingClientRect(); return { top, bottom }; }));
  assert.ok(word.bottom <= line.top + 0.5 || word.top >= line.top + 2.5, `${where}: ${JSON.stringify({ word, line })}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });

for (const [size, width, height, colorScheme] of [['laptop', 1280, 640, 'light'], ['phone', 390, 664, 'light'], ['small phone', 320, 568, 'dark']]) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme }), asked = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: html }); });
  await page.goto('http://fictional.test/runs/merchant');
  const look = () => page.evaluate(() => {
    const strip = document.querySelector('.strip').getBoundingClientRect();
    return { screens: [...document.querySelectorAll('[data-screen]')].filter(s => s.offsetHeight).map(s => s.dataset.screen),
      disclosed: strip.top >= 0 && strip.bottom <= innerHeight, sideways: document.documentElement.scrollWidth > innerWidth, focus: document.activeElement.textContent.trim() };
  });
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-${name}.png`) }); };
  const alert = { screens: ['alert'], disclosed: true, sideways: false };
  assert.partialDeepStrictEqual(await look(), alert, size);
  // The two days are to scale, by what the store counted in each.
  const counted = await page.locator('[data-screen=alert] .counted').evaluateAll(all => all.map(day => day.getBoundingClientRect().height));
  assert.ok(Math.abs(counted[1] / counted[0] - 332831 / 448073) < 0.005, `${size}: ${counted}`);
  await shot('alert');
  const go = (to, press) => { const button = page.locator(`[data-screen]:not([hidden]) [data-go=${to}]`); return press ? button.press('Enter') : button.click(); };
  const answer = { ...alert, screens: ['answer'], focus: 'About 24% of the drop is explained' }, card = { ...alert, screens: ['decision'], focus: 'Mark 7 orders as paid?' };
  const seen = async (want, where) => assert.partialDeepStrictEqual(await look(), want, `${size}: ${where}`);
  await go('answer', true);
  await seen(answer, 'the answer');
  await shot('answer');
  // The bar is to scale, and both amounts and the way on are seen without scrolling or opening anything.
  const high = await page.locator('.bar i').evaluateAll(all => all.map(part => part.getBoundingClientRect().height));
  assert.ok(Math.abs(high[0] / (high[0] + high[1]) - 0.236) < 0.005, `${size}: ${high}`);
  const amounts = await page.locator('.parts b, [data-screen=answer] .go').evaluateAll(all => all.map(b => [b.textContent, b.getBoundingClientRect().bottom <= innerHeight]));
  assert.deepEqual(amounts, [['₹27,247', true], ['₹87,994', true], ['See the proposed fix', true]], size);
  // Evidence opens over the reader's place and gives it back: the scroll, the open sections, the focus and the history.
  await go('decision');
  await page.locator('[data-screen=decision] summary').click();
  await go('answer');
  const OPENED = ['Likely cause', 'See the 5 checks', 'Store orders against Razorpay payments', 'The unpaid orders themselves'];
  for (const name of OPENED) await page.locator('[data-screen=answer] summary').getByText(name, { exact: true }).click();
  assert.equal((await look()).sideways, false, size);
  if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-answer-open.png`), fullPage: true });
  const panel = page.locator('.evidence-panel'), open = id => page.locator(`[data-screen]:not([hidden]) [data-open="${id}"]`).last();
  const place = () => page.evaluate(() => ({ y: Math.round(scrollY), sections: [...document.querySelectorAll('[data-screen] details[open] > summary')].map(s => s.textContent), focus: document.activeElement.dataset.open,
    step: [history.length, history.state], hidden: document.querySelector('[data-when=""]').hidden, sideways: document.documentElement.scrollWidth > innerWidth }));
  for (const [id, words] of [['cause', 'delayed webhook deliveries'], ['record:order:10843', 'Order order:10843'], ['c4', 'came to 7']]) {
    await open(id).scrollIntoViewIfNeeded();
    await open(id).focus();
    const before = await place();
    assert.deepEqual([before.sections, before.focus, before.sideways], [[...OPENED, 'See the 7 orders'], id, false], `${size}: ${id}`);
    await page.keyboard.press('Enter');
    assert.ok((await panel.innerText()).includes(words), `${size}: ${id} opens its own claim`);
    assert.equal(await page.evaluate(() => document.querySelector('.evidence-panel').matches(':modal')), size !== 'laptop', size);
    if (id !== 'c4') await shot(`evidence-${id.split(':')[0]}`);
    await (id === 'c4' ? page.keyboard.press('Escape') : panel.getByRole('button', { name: 'Close' }).click());
    assert.equal(await panel.isVisible(), false, size);
    assert.deepEqual(await place(), before, `${size}: closing ${id} gives the place back`);
  }
  // A double-click opens the one claim it began on, whatever the panel brings under the pointer: here, its Close, on purpose.
  const under = await page.addStyleTag({ content: '.evidence-panel [data-evidence=close]{position:fixed;inset:0;width:100%}' });
  await open('record:order:10843').scrollIntoViewIfNeeded();
  const target = await open('record:order:10843').boundingBox();
  await page.mouse.dblclick(target.x + target.width / 2, target.y + target.height / 2);
  assert.equal(await panel.locator('h2').filter({ visible: true }).innerText(), 'order:10843', `${size}: a double-click`);
  await under.evaluate(style => style.remove());
  await panel.getByRole('button', { name: 'Close' }).click();
  assert.equal((await place()).focus, 'record:order:10843', `${size}: a double-click returns to its own button`);
  // Following a record inside the panel is not a step in the page. Where the panel covers the page, the browser's Back
  // closes it. Beside the page, Back leaves the screen, and the panel closes with it.
  await open('cause').focus();
  const reading = await place();
  await page.keyboard.press('Enter');
  const steps = await page.evaluate(() => history.length);
  await panel.locator('[data-claim="record:order:10836"]').first().click();
  assert.equal(await page.evaluate(() => history.length), steps, size);
  await page.goBack();
  if (size !== 'laptop') {
    assert.equal(await panel.isVisible(), false, size);
    assert.deepEqual(await place(), reading, `${size}: browser Back closes the evidence`);
    await page.goBack();
  }
  await seen(card, 'browser Back with evidence open');
  assert.equal(await panel.isVisible(), false, size);
  await page.locator('[data-screen=decision] summary').click();
  await page.goBack();
  await seen(answer, 'browser Back to the answer');
  // The decision card: both choices are prepared.
  await go('decision', true);
  await seen(card, 'the decision card');
  await shot('decision');
  await page.locator('[data-screen=decision] summary').press('Enter');
  assert.equal(await page.locator('[data-screen=decision] details li').filter({ visible: true }).count(), 7, `${size}: the orders are listed`);
  assert.equal((await look()).sideways, false);
  assert.deepEqual(await page.locator('[data-decide]').evaluateAll(all => all.map(b => [b.textContent, b.disabled])), [['Approve', false], ['Reject', false]], size);
  if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-decision-full.png`), fullPage: true });
  await go('answer');
  await seen(answer, 'back from the decision card');
  await page.goBack();
  // The browser's own Back and Forward move between screens and never leave the demo.
  await page.goBack();
  await seen(answer, 'browser Back');
  await page.goForward();
  await seen(card, 'browser Forward');
  assert.equal(asked.length, 1, 'moving between screens asked the server for something');
  // Refreshed from the end of a longer screen, where a browser would put the reader back.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.reload();
  assert.partialDeepStrictEqual(await look(), alert, `${size}: a refresh starts again`);
  await page.goBack();
  await seen(answer, 'browser Back after a refresh');
  // History outlives a new version of the page, so it can name a screen that is gone, as these two are.
  await page.evaluate(() => { history.replaceState('check-1', ''); history.pushState('findings', ''); });
  await page.goBack();
  await seen({ ...alert, focus: 'Your store’s revenue is down 26%' }, 'a screen that is gone');
  // What follows each decision on the recorded incident, as the simulator found it.
  const heights = part => page.locator(`[data-screen]:not([hidden]) ${part}`).evaluateAll(all => all.map(e => e.getBoundingClientRect().height));
  const lengths = () => page.locator('[data-screen]:not([hidden]) .receipts g > path:first-child').evaluateAll(all => all.map(path => path.getBBox().height));
  const result = async (screen, focus) => {
    await seen({ ...alert, screens: [screen], focus }, screen);
    if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-recorded-${screen}.png`), fullPage: true });
    for (const summary of await page.locator(`[data-screen=${screen}] summary`).all()) await summary.click();
    await page.evaluate(() => scrollTo(0, 0));
    assert.equal((await look()).sideways, false, `${size}: ${screen}, with everything opened`);
    if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-recorded-${screen}-open.png`), fullPage: true });
  };
  const decide = async name => { for (const to of ['answer', 'decision']) await go(to); await page.locator(`[data-decide=${name}]`).press('Enter'); };
  await decide('approve');
  await result('approve', '7 orders are now marked as paid');
  toScale(await lengths(), proposal.orders.map(o => o.paise), `${size}: the orders`);
  await go('later', true);
  await result('later', 'After 48 hours, revenue is back, but 59 more orders got stuck');
  toScale(await heights('.day > i'), [...approve.windows.flatMap(d => [d.revenue_paise, d.weeks.reduce((sum, week) => sum + week.revenue_paise, 0) / d.weeks.length]), approve.newly_stuck.reduce((sum, o) => sum + o.paise, 0)], `${size}: the days`);
  await clearOfLine(page, size);
  await go('alert');
  await decide('reject');
  await result('reject', 'You rejected the fix, so nothing was changed');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}: ok`);
}

for (const [size, width, height, colorScheme] of [['laptop', 1280, 640, 'light'], ['phone', 390, 664, 'light'], ['small phone', 320, 568, 'dark']]) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme }), asked = [], errors = [];
  let body = whole;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => { asked.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body }); });
  await page.goto('http://fictional.test/runs/merchant');
  const on = async (screen, focus, where) => assert.deepEqual(await page.evaluate(() => {
    const strip = document.querySelector('.strip').getBoundingClientRect();
    return { screens: [...document.querySelectorAll('[data-screen]')].filter(s => s.offsetHeight).map(s => s.dataset.screen), focus: document.activeElement.textContent.trim(),
      disclosed: strip.top >= 0 && strip.bottom <= innerHeight, sideways: document.documentElement.scrollWidth > innerWidth };
  }), { screens: [screen], focus, disclosed: true, sideways: false }, `${size}: ${where}`);
  const button = name => page.locator('[data-screen]:not([hidden])').getByRole('button', { name, exact: true });
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-${name}.png`), fullPage: true }); };
  const toCard = async () => { for (const name of ['Find out why', 'See the proposed fix']) await button(name).press('Enter'); };
  const steps = () => page.evaluate(() => history.length);
  const APPROVE = 'Approve', REJECT = 'Reject';
  const ALERT = 'Your store’s revenue is down 32%', CARD = 'Mark 6 orders as paid?', PAID = '6 orders are now marked as paid', NOTHING = 'You rejected the fix, so nothing was changed',
    LATER = 'After 48 hours, it is unclear if revenue is back, and 4 more orders got stuck';

  // Approved twice in one instant, then rejected before the screen could change: one execution, and the first word stands.
  await toCard();
  const before = await steps();
  await page.evaluate(() => { for (const name of ['approve', 'approve', 'reject']) document.querySelector(`[data-decide=${name}]`).click(); });
  await on('approve', PAID, 'approved');
  assert.equal(await steps(), before + 1, `${size}: approving twice is one step`);
  await shot('approved');
  // The decision can be read again, and cannot be made again.
  await button('Back').press('Enter');
  await on('decision', CARD, 'reviewing an approval');
  assert.equal(await page.locator('[data-decide]').filter({ visible: true }).count(), 0, `${size}: no second choice`);
  assert.equal(await page.getByText('You approved this fix.').isVisible(), true, size);
  await shot('reviewed');
  await button('See what happened').press('Enter');
  await on('approve', PAID, 'back to the result');
  // Moving the clock is the visitor's own step.
  await button('Move the clock 48 hours forward').press('Enter');
  await on('later', LATER, '48 hours later');
  await shot('later');
  await button('Back').click();
  await on('approve', PAID, 'back from the follow-up');
  await page.goBack();
  await on('later', LATER, 'browser Back to the follow-up');

  // Started again: Back finds the old result's place in history, and shows a card that is still to be decided.
  await button('Start again').press('Enter');
  await on('alert', ALERT, 'started again');
  await page.goBack();
  await on('decision', CARD, 'browser Back to a follow-up that no longer stands');
  await button(REJECT).press('Enter');
  await on('reject', NOTHING, 'rejected');
  await shot('rejected');
  await button('Back').click();
  assert.equal(await page.getByText('You rejected this fix.').isVisible(), true, size);
  assert.equal(await page.getByText('You approved this fix.').isVisible(), false, size);
  assert.equal(asked.length, 1, 'deciding asked the server for something');

  // A refresh forgets the decision, though the browser's history still names its screen.
  await page.goBack();
  await on('reject', NOTHING, 'browser Back to the result');
  await page.goBack();
  await page.reload();
  assert.equal(await page.locator('[data-screen=alert]').isVisible(), true, `${size}: a refresh starts again`);
  await page.goForward();
  await on('decision', CARD, 'browser Forward after a refresh');
  assert.equal(await button(APPROVE).isVisible(), true, size);

  // A real double-click. Its second half falls on the new screen, here on a button put under the pointer on purpose.
  body = partly;
  await page.reload();
  await toCard();
  await page.addStyleTag({ content: '[data-screen=approve] [data-restart]{position:fixed;inset:0;width:100%}' });
  const doubled = await steps();
  await button(APPROVE).dblclick();
  await on('approve', 'Only 4 of 6 orders were marked as paid', 'a double-click');
  assert.equal(await steps(), doubled + 1, `${size}: a double-click is one step`);
  await page.reload();
  await toCard();
  await button(APPROVE).click();
  await shot('partly-approved');
  await button('Move the clock 48 hours forward').click();
  await shot('partly-later');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}, deciding: ok`);
}

// The second incident: opened from the first, with nothing to decide, and then followed for 48 hours.
await Promise.all([['laptop', 1280, 640, 'light'], ['phone', 390, 664, 'light'], ['small phone', 320, 568, 'dark']].map(async ([size, width, height, colorScheme]) => {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: route.request().url().endsWith('/second') ? second : html }));
  await page.goto('http://fictional.test/runs/merchant');
  const button = name => page.locator('[data-screen]:not([hidden])').getByRole('button', { name, exact: true }), next = page.getByRole('link', { name: 'See the second incident' });
  const on = async (heading, where) => assert.deepEqual(await page.evaluate(() => {
    const strip = document.querySelector('.strip').getBoundingClientRect();
    return { heading: document.querySelector('[data-screen]:not([hidden]) h1').textContent.trim(), disclosed: strip.top >= 0 && strip.bottom <= innerHeight, sideways: document.documentElement.scrollWidth > innerWidth };
  }), { heading, disclosed: true, sideways: false }, `${size}: ${where ?? heading}`);
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-second-${name}.png`), fullPage: true }); };
  const END = 'After 48 hours, revenue is back, and no orders got stuck';
  for (const name of ['Find out why', 'See the proposed fix']) await button(name).click();
  assert.equal(await next.count(), 0, `${size}: no offer before the first incident is finished`);
  // The second half of a double-click on Reject falls on the link, put under the pointer on purpose, and does not follow it.
  const under = await page.addStyleTag({ content: '[data-next] a{position:fixed;inset:0;width:100%}' });
  await button('Reject').dblclick();
  await on('You rejected the fix, so nothing was changed', 'a double-click');
  await under.evaluate(style => style.remove());
  assert.equal(new URL(page.url()).pathname, '/runs/merchant', size);
  assert.ok((await next.boundingBox()).height >= 44, `${size}: the link is large enough to touch`);
  await shot('offer');
  await next.click();
  await page.waitForURL('**/second');
  await on('Your store’s revenue is down 34%');
  await shot('alert');
  await button('Find out why').click();
  await on('None of the drop is explained');
  await shot('answer');
  for (const summary of await page.locator('[data-screen=answer] summary').all()) await summary.click();
  await page.evaluate(() => scrollTo(0, 0));
  await on('None of the drop is explained', 'with everything opened');
  await shot('answer-open');
  await button('See the recommendation').click();
  await on('Change nothing and keep watching');
  await shot('recommendation');
  // Again, with a double-click each time: neither the answer nor the recommendation is skipped, whatever lands under it.
  await page.reload();
  const onward = await page.addStyleTag({ content: '[data-screen=answer] .go{position:fixed;inset:0;width:100%}' });
  await button('Find out why').dblclick();
  await on('None of the drop is explained', 'a double-click on the alert');
  await onward.evaluate(style => style.remove());
  const clock = await page.addStyleTag({ content: '[data-screen=decision] [data-go=later]{position:fixed;inset:0;width:100%}' });
  await button('See the recommendation').dblclick();
  await on('Change nothing and keep watching', 'a double-click on the recommendation');
  await clock.evaluate(style => style.remove());
  // Its second half falls on the new screen, here on a button put under the pointer on purpose.
  const restart = await page.addStyleTag({ content: '[data-screen=later] [data-restart]{position:fixed;inset:0;width:100%}' });
  await button('Move the clock 48 hours forward').dblclick();
  await on(END, 'a double-click on the clock');
  await restart.evaluate(style => style.remove());
  const back = page.getByRole('link', { name: 'Go to the first incident' });
  assert.ok((await back.boundingBox()).height >= 44, `${size}: the link back is large enough to touch`);
  await shot('later');
  await clearOfLine(page, `${size}, second incident`);
  for (const summary of await page.locator('[data-screen=later] summary').all()) await summary.click();
  await page.evaluate(() => scrollTo(0, 0));
  await on(END, 'with everything opened');
  await shot('later-open');
  await button('Back').click();
  await on('Change nothing and keep watching', 'back from the follow-up');
  await page.goBack();
  await on(END, 'browser Back');
  await button('Start again').click();
  await on('Your store’s revenue is down 34%', 'started again');
  await page.goBack();
  await on(END, 'browser Back to the end');
  await back.click();
  await page.waitForURL('**/runs/merchant');
  await on('Your store’s revenue is down 26%', 'the first incident again');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}, second incident: ok`);
}));
await browser.close();
