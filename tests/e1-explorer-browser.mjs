// Optional real-browser companion to tests/e1-merchant-explorer.test.mjs, on the fictional page. Run with
// node tests/e1-explorer-browser.mjs where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PAY } from './fixtures/e1-evidence.mjs';
import { hostPage, story } from './fixtures/e1-explorer-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ends = [], html = hostPage(story({ after: end => ends.push(end) }));
const browser = await chromium.launch({ channel: 'chrome', headless: true });

// 920 px puts the panel beside a page that must wrap its text again. 390 px gives the panel the whole screen.
// All are short, so that a view in the panel has somewhere to scroll.
const SCREENS = { desktop: [1280, 560], narrow: [920, 560], phone: [390, 560] };
const ORDER = '.evidence-body > :not([hidden]) [data-claim="record:order:41"]', PAYMENT = `.evidence-body > :not([hidden]) [data-claim="record:${PAY}"]`;
const BACK = '[data-evidence=back]', CLOSE = '[data-evidence=close]';

async function visit(size, press) {
  const phone = size === 'phone', page = await browser.newPage({ viewport: { width: SCREENS[size][0], height: SCREENS[size][1] }, hasTouch: phone });
  const asked = [], errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => asked.push(route.request().url()) === 1 ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto('http://fictional.test/');
  // A reader mid-task: one section open, a decision half written, and the page scrolled.
  await page.locator('#more > summary').click();
  await page.locator('#decision input').check();
  await page.locator('#decision textarea').fill('Half written');
  const go = async selector => {
    const at = page.locator(selector).first();
    if (press === 'keyboard') { await at.focus(); await page.keyboard.press('Enter'); } else if (phone) await at.tap(); else await at.click();
  };
  // Everything Close must bring back, and everything evidence must leave alone.
  const state = () => page.evaluate(() => ({ y: Math.round(scrollY), box: Math.round(document.querySelector('.box').scrollTop), focus: document.activeElement.dataset.open ?? null,
    more: document.querySelector('#more').open, open: document.querySelector('.evidence-panel').open, decision: JSON.stringify([...new FormData(document.querySelector('#decision'))]),
    stored: localStorage.length + sessionStorage.length + document.cookie.length, history: history.length, url: location.href }));
  const settle = () => page.evaluate(() => new Promise(done => setTimeout(done, 150)));
  // Selected from the middle of the screen, as a reader would, and before anything has moved.
  const from = async id => {
    await page.evaluate(claim => {
      const button = document.querySelector(`[data-open="${claim}"]`);
      button.scrollIntoView({ block: 'center', behavior: 'instant' });
      button.focus({ preventScroll: true });
    }, id);
    await settle();
    return state();
  };
  const screenTop = id => page.evaluate(claim => document.querySelector(`[data-open="${claim}"]`).getBoundingClientRect().top, id);
  // On the screen and not clipped by a box around it.
  const seen = id => page.evaluate(claim => {
    const button = document.querySelector(`[data-open="${claim}"]`), { x, y, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }, id);
  const heading = () => page.evaluate(() => document.activeElement.textContent);
  const end = async () => {
    assert.deepEqual(errors, []);
    assert.equal(asked.length, 1, 'opening evidence asked for something');
    await page.close();
  };
  return { page, go, state, settle, from, screenTop, seen, heading, end };
}

const same = (after, before, message) => assert.deepEqual(after, before, message);
const steps = {
  // The ticket's own path. The panel is scrolled first, so Back has a place inside it to restore as well.
  async 'explanation to order to payment and back'({ page, go, state, settle, from, screenTop, heading }, size) {
    const before = await from('summary'), top = await screenTop('summary');
    await go('[data-open=summary]');
    assert.equal(await heading(), 'Main explanation');
    assert.equal(await page.locator('.evidence-panel').evaluate(d => d.matches(':modal')), size === 'phone');
    const box = await page.locator('.evidence-panel').boundingBox();
    assert.deepEqual([box.x, box.width, box.height], size === 'phone' ? [0, 390, 560] : [SCREENS[size][0] - 420, 420, 560]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.evidence-body').scrollWidth <= document.querySelector('.evidence-body').clientWidth));
    assert.ok(Math.abs(await screenTop('summary') - top) <= 1, 'the selected words moved when the panel opened');
    if (size !== 'phone') assert.ok(await page.evaluate(() => document.querySelector('main').getBoundingClientRect().right <= document.querySelector('.evidence-panel').getBoundingClientRect().left), 'the panel covers the page');
    await go(ORDER);
    assert.equal(await heading(), 'order:41');
    const inside = await page.locator('.evidence-body').evaluate(b => { b.scrollTop = 40; return b.scrollTop; });
    assert.equal(inside, 40);
    await page.locator(PAYMENT).evaluate(b => b.focus({ preventScroll: true }));
    await page.keyboard.press('Enter');
    assert.equal(await heading(), PAY);
    assert.equal(await page.locator('.evidence-body').evaluate(b => b.scrollTop), 0);
    await go(BACK);
    assert.deepEqual([await heading(), await page.locator('.evidence-body').evaluate(b => b.scrollTop)], [PAY, inside]);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BUTTON');
    await go(BACK);
    assert.equal(await heading(), 'order:41');
    assert.equal(await page.locator(BACK).textContent(), 'Back to the page');
    await go(BACK);
    await settle();
    same(await state(), before);
  },
  async 'Close and Escape return from any depth'({ page, go, state, settle, from }) {
    for (const leave of [() => go(CLOSE), () => page.keyboard.press('Escape'),
      // Escape still works after the reader presses on plain words in the panel, which takes focus off its links.
      async () => { await page.locator('.evidence-body > :not([hidden]) p').first().click(); await page.keyboard.press('Escape'); }]) {
      const before = await from('c1');
      await go('[data-open=c1]');
      await go(ORDER);
      await leave();
      await settle();
      same(await state(), before, String(leave));
    }
  },
  async 'a place inside a scrolling box, after the page moved'({ page, go, state, settle, from, screenTop, seen }, size) {
    // The second way is what a phone's own Back does.
    for (const leave of [() => go(CLOSE), () => page.evaluate(() => document.querySelector('.evidence-panel').requestClose())]) {
      const before = await from('side_finding:1'), top = await screenTop('side_finding:1');
      assert.ok(before.box > 0);
      await go('[data-open="side_finding:1"]');
      if (size !== 'phone') assert.ok(await seen('side_finding:1') && Math.abs(await screenTop('side_finding:1') - top) <= 1, 'the box scrolled the selected words away');
      await page.evaluate(() => { document.querySelector('.box').scrollTop = 0; document.querySelector('#more').open = false; scrollTo({ top: 0, behavior: 'instant' }); });
      await leave();
      await settle();
      same(await state(), before, String(leave));
    }
  },
  async 'turning the screen keeps the view, and the page then keeps the selected words in place'({ page, go, state, settle, from, screenTop, heading }, size) {
    const before = await from('summary'), top = await screenTop('summary');
    await go('[data-open=summary]');
    await go(ORDER);
    await page.setViewportSize({ width: size === 'phone' ? 1000 : 600, height: 560 });
    await settle();
    assert.equal(await page.locator('.evidence-panel').evaluate(d => d.open && d.matches(':modal')), size !== 'phone');
    assert.equal(await heading(), 'order:41');
    await go(CLOSE);
    await settle();
    const after = await state();
    assert.ok(Math.abs(await screenTop('summary') - top) <= 1);
    same({ ...after, y: 0, box: 0 }, { ...before, y: 0, box: 0 });
  },
  async 'a screen turned in between still shows the selected words, inside a box or not'({ page, go, settle, from, seen }, size) {
    for (const id of ['summary', 'side_finding:1']) {
      await page.setViewportSize({ width: SCREENS[size][0], height: 900 });
      await from(id);
      await page.evaluate(() => scrollBy({ top: -300, behavior: 'instant' })); // Near the bottom of the screen.
      await go(`[data-open="${id}"]`);
      await page.setViewportSize({ width: size === 'phone' ? 844 : 600, height: 390 });
      await settle();
      await go(CLOSE);
      await settle();
      assert.ok(await seen(id), id);
    }
  },
  async 'a page that drew itself again gets back its sections, its box and the focus'({ page, go, state, settle, from, seen }) {
    // The selected words are in a section with no id of its own, inside the box. The other section has an id.
    await page.evaluate(() => {
      const button = document.querySelector('[data-open="side_finding:1"]'), section = document.createElement('details');
      button.id = 'reader';
      button.parentElement.before(section);
      section.append(button.parentElement);
      section.open = true;
    });
    const before = await from('side_finding:1');
    await go('#reader');
    await page.evaluate(() => {
      const main = document.querySelector('main'), next = main.cloneNode(true);
      for (const section of next.querySelectorAll('details')) section.open = false;
      main.replaceWith(next);
    });
    await go(CLOSE);
    await settle();
    assert.ok(await seen('side_finding:1'));
    same(await state(), before);
  },
  async 'a page that dropped the selected words keeps the reader at the same scroll position'({ page, go, state, settle, from }) {
    const { y } = await from('c1');
    await go('[data-open=c1]');
    await page.evaluate(() => { document.querySelector('[data-open=c1]').remove(); scrollTo({ top: 0, behavior: 'instant' }); });
    await go(CLOSE);
    await settle();
    const after = await state();
    assert.deepEqual([after.open, after.y], [false, y]);
  },
  async 'another claim starts again, a redrawn page still gets focus, and an unknown investigation opens nothing'({ page, go, state, settle, from, heading }, size) {
    if (size !== 'phone') { // On a phone the panel covers the page, so nothing else can be selected.
      await from('summary');
      await go('[data-open=summary]');
      await go(ORDER);
      await go('[data-open=c1]');
      assert.equal(await page.locator('.evidence-body > *').count(), 1);
      await go(BACK);
      assert.deepEqual([(await state()).open, (await state()).focus], [false, 'c1']);
    }
    const before = await from('not-a-claim');
    await page.evaluate(() => { document.querySelector('[data-open=not-a-claim]').id = 'reader'; });
    await go('[data-open=not-a-claim]');
    assert.match(await heading(), /not part of this investigation/);
    await page.evaluate(() => { const old = document.querySelector('#reader'); old.replaceWith(old.cloneNode(true)); });
    await go(CLOSE);
    await settle();
    same(await state(), before);
    assert.match(await page.evaluate(() => { try { window.openEvidence({ investigationId: 'other', claimId: 'c1' }); return 'opened'; } catch (e) { return e.message; } }), /No evidence was prepared/);
    same(await state(), before);
  },
  async 'Tab stays in a panel that covers the page, and can leave one beside it'({ page, go, from }, size) {
    await from('summary');
    await go('[data-open=summary]');
    const left = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      left.push(await page.evaluate(() => document.activeElement !== document.body && !document.activeElement.closest('.evidence-panel')));
    }
    assert.equal(left.includes(true), size !== 'phone');
  },
};

try {
  const runs = Object.keys(SCREENS).flatMap(size => ['keyboard', 'pointer'].flatMap(press => Object.entries(steps).map(([name, run]) => ({ size, press, name, run }))));
  const failed = [];
  for (let i = 0; i < runs.length; i += 6) await Promise.all(runs.slice(i, i + 6).map(async ({ size, press, name, run }) => {
    try {
      const seen = await visit(size, press);
      await run(seen, size);
      await seen.end();
    } catch (error) { failed.push(`${size}, ${press}: ${name}\n${error.stack}`); }
  }));
  assert.deepEqual(failed, [], failed.join('\n\n'));
  console.log(`${runs.length} evidence paths passed: ${Object.keys(steps).length} at ${Object.keys(SCREENS).length} screen sizes, by keyboard and by pointer. No request, nothing stored.`);
} finally {
  await browser.close();
  ends.forEach(end => end());
}
