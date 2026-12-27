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

const { chromium } = createRequire(import.meta.url)('playwright');
const html = await GET().text(), second = await GET_SECOND().text(), shots = process.argv[2];
// How deciding behaves in every order of clicks is tried on the handwritten example, and on a version of it whose fix changed
// only four of the six orders. The public incident's own results are looked at once each.
const example = (edit = () => {}) => { const raw = JSON.parse(readFileSync(EXAMPLE, 'utf8')); edit(raw); return demoHtml(readIncident(raw)); };
const whole = example(), partly = example(raw => { raw.branches.approve.applied.length = 4; });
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
  // Evidence opens over the reader's place and gives it back: the scroll, the open sections, the focus and the history.
  await go('decision');
  await page.locator('[data-screen] summary').click();
  await go('findings');
  const panel = page.locator('.evidence-panel'), open = id => page.locator(`[data-screen]:not([hidden]) [data-open="${id}"]`).last();
  const place = () => page.evaluate(() => ({ y: Math.round(scrollY), sections: [...document.querySelectorAll('[data-screen] details')].map(d => d.open), focus: document.activeElement.dataset.open,
    step: [history.length, history.state], hidden: document.querySelector('[data-when=""]').hidden, sideways: document.documentElement.scrollWidth > innerWidth }));
  for (const [id, words] of [['cause', 'delayed webhook deliveries'], ['record:order:10843', 'Order order:10843'], ['c4', 'came to 7']]) {
    await open(id).scrollIntoViewIfNeeded();
    await open(id).focus();
    const before = await place();
    assert.deepEqual([before.sections, before.focus, before.sideways], [[true], id, false], `${size}: ${id}`);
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
  await seen({ ...alert, screens: ['decision'], focus: 'The proposed fix' }, 'browser Back with evidence open');
  assert.equal(await panel.isVisible(), false, size);
  await page.locator('[data-screen] summary').click();
  await go('findings');
  await page.evaluate(() => { history.go(-3); });
  await page.waitForFunction(() => history.state === 'check-1');
  await go('findings');
  // The decision card: both choices are prepared.
  await go('decision', true);
  await seen({ ...alert, screens: ['decision'], focus: 'The proposed fix' }, 'the decision card');
  await shot('decision');
  await page.locator('[data-screen] summary').press('Enter');
  assert.equal(await page.locator('[data-screen=decision] details li').filter({ visible: true }).count(), 7, `${size}: the orders are listed`);
  assert.equal((await look()).sideways, false);
  assert.deepEqual(await page.locator('[data-decide]').evaluateAll(all => all.map(b => [b.textContent, b.disabled])), [['Approve (simulated store)', false], ['Reject (simulated store)', false]], size);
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
  // What follows each decision on the recorded incident, as the simulator found it.
  const result = async (screen, focus) => {
    await seen({ ...alert, screens: [screen], focus }, screen);
    if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-recorded-${screen}.png`), fullPage: true });
  };
  const decide = async name => { for (const to of ['check-1', 'findings', 'decision']) await go(to); await page.locator(`[data-decide=${name}]`).press('Enter'); };
  await decide('approve');
  await result('approve', '7 orders are now marked as paid');
  await go('later', true);
  await result('later', '48 hours later');
  await go('alert');
  await decide('reject');
  await result('reject', 'Nothing was changed');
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
  const toCard = async () => { for (const name of ['See what was checked', 'Skip to findings', 'See the proposed fix']) await button(name).press('Enter'); };
  const steps = () => page.evaluate(() => history.length);
  const APPROVE = 'Approve (simulated store)', REJECT = 'Reject (simulated store)';
  const ALERT = 'Your store’s revenue is down 32%', CARD = 'The proposed fix', PAID = '6 orders are now marked as paid', NOTHING = 'Nothing was changed';

  // Approved twice in one instant, then rejected before the screen could change: one execution, and the first word stands.
  await toCard();
  const before = await steps();
  await page.evaluate(() => { for (const name of ['approve', 'approve', 'reject']) document.querySelector(`[data-decide=${name}]`).click(); });
  await on('approve', PAID, 'approved');
  assert.equal(await steps(), before + 1, `${size}: approving twice is one step`);
  await shot('approved');
  // The decision can be read again, and cannot be made again.
  await button('Review the decision').press('Enter');
  await on('decision', CARD, 'reviewing an approval');
  assert.equal(await page.locator('[data-decide]').filter({ visible: true }).count(), 0, `${size}: no second choice`);
  assert.equal(await page.getByText('You approved this fix.').isVisible(), true, size);
  await shot('reviewed');
  await button('See what happened').press('Enter');
  await on('approve', PAID, 'back to the result');
  // Moving the clock is the visitor's own step.
  await button('Move the clock 48 hours forward').press('Enter');
  await on('later', '48 hours later', '48 hours later');
  await shot('later');
  await button('Back to what was changed').click();
  await on('approve', PAID, 'back from the follow-up');
  await page.goBack();
  await on('later', '48 hours later', 'browser Back to the follow-up');

  // Started again: Back finds the old result's place in history, and shows a card that is still to be decided.
  await button('Start again').press('Enter');
  await on('alert', ALERT, 'started again');
  await page.goBack();
  await on('decision', CARD, 'browser Back to a follow-up that no longer stands');
  await button(REJECT).press('Enter');
  await on('reject', NOTHING, 'rejected');
  await shot('rejected');
  await button('Review the decision').click();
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
  const shot = async name => { await page.waitForFunction(() => !document.getAnimations().length); if (shots) await page.screenshot({ path: join(shots, `${size.replace(' ', '-')}-second-${name}.png`), fullPage: true }); };
  for (const name of ['See what was checked', 'Skip to findings', 'See the proposed fix']) await button(name).click();
  assert.equal(await next.count(), 0, `${size}: no offer before the first incident is finished`);
  // The second half of a double-click on Reject falls on the link, put under the pointer on purpose, and does not follow it.
  const under = await page.addStyleTag({ content: '[data-next] a{position:fixed;inset:0;width:100%}' });
  await button('Reject (simulated store)').dblclick();
  await on('Nothing was changed', 'a double-click');
  await under.evaluate(style => style.remove());
  assert.equal(new URL(page.url()).pathname, '/runs/merchant', size);
  assert.ok((await next.boundingBox()).height >= 44, `${size}: the link is large enough to touch`);
  await shot('offer');
  await next.click();
  await page.waitForURL('**/second');
  await on('Your store’s revenue is down 34.21%');
  await shot('alert');
  await button('See what was checked').click();
  for (let n = 1; n < 5; n++) { await shot(`check-${n}`); await button('Next check').click(); }
  await shot('check-5');
  await button('See the findings').click();
  await on('What was found');
  await shot('findings');
  await button('See the recommendation').click();
  await on('Change nothing and keep watching');
  await shot('recommendation');
  // Again, with a double-click on the way to the recommendation: it does not move the clock.
  await page.reload();
  await button('See what was checked').click();
  await button('Skip to findings').click();
  const clock = await page.addStyleTag({ content: '[data-screen=decision] [data-go=later]{position:fixed;inset:0;width:100%}' });
  await button('See the recommendation').dblclick();
  await on('Change nothing and keep watching', 'a double-click on the recommendation');
  await clock.evaluate(style => style.remove());
  // Its second half falls on the new screen, here on a button put under the pointer on purpose.
  const restart = await page.addStyleTag({ content: '[data-screen=later] [data-restart]{position:fixed;inset:0;width:100%}' });
  await button('Move the clock 48 hours forward').dblclick();
  await on('48 hours later', 'a double-click on the clock');
  await restart.evaluate(style => style.remove());
  const back = page.getByRole('link', { name: 'Go to the first incident' });
  assert.ok((await back.boundingBox()).height >= 44, `${size}: the link back is large enough to touch`);
  await shot('later');
  await button('Back to the recommendation').click();
  await on('Change nothing and keep watching', 'back from the follow-up');
  await page.goBack();
  await on('48 hours later', 'browser Back');
  await button('Start again').click();
  await on('Your store’s revenue is down 34.21%', 'started again');
  await page.goBack();
  await on('48 hours later', 'browser Back to the end');
  await back.click();
  await page.waitForURL('**/runs/merchant');
  await on('Your store’s revenue is down 25.72%', 'the first incident again');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${size}, second incident: ok`);
}));
await browser.close();
