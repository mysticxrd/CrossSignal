// Optional real-browser companion to tests/e1-judgment-panel.test.mjs, on fictional investigations. Run with
// node tests/e1-judgment-browser.mjs [folder for screenshots] where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openJudgments } from '../e1/judgment-store.mjs';
import { serveJudgments } from '../e1/judgment-panel.mjs';
import { fictionalDiscovery } from './fixtures/e1-judgment-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const SCREENS = { desktop: [1280, 800], tablet: [1000, 800], phone: [390, 844] }, shots = process.argv[2];

async function visit(browser, size, press) {
  const folder = mkdtempSync(join(tmpdir(), 'e1-judgment-ui-')), name = `${size}, ${press}`;
  const discovery = fictionalDiscovery(folder);
  const { server, url } = await serveJudgments(discovery, openJudgments(join(folder, 'judgments.sqlite')));
  const context = await browser.newContext({ viewport: { width: SCREENS[size][0], height: SCREENS[size][1] }, hasTouch: size === 'phone' }), page = await context.newPage();
  const errors = [], external = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (new URL(r.url()).origin !== url) external.push(r.url()); });
  const at = selector => page.locator(selector), focused = read => page.evaluate(read);
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: sideways scroll`);
  const shot = async label => { if (shots) await page.screenshot({ path: join(shots, `${size}-${label}.png`), fullPage: size !== 'desktop' }); };
  // By keyboard an answer is reached as a reader reaches it: Tab into the group, then the arrows.
  const choose = async (id, value) => {
    const answer = at(`input[name=${id}][value=${value}]`);
    if (press === 'pointer') return size === 'phone' ? answer.tap() : answer.click();
    await at(`input[name=${id}]`).first().focus();
    await page.keyboard.press('Space');
    for (let i = 0; i < 4 && !await answer.isChecked(); i++) await page.keyboard.press('ArrowRight');
    assert.ok(await answer.isChecked());
  };
  const go = async selector => {
    if (press === 'pointer') return size === 'phone' ? at(selector).tap() : at(selector).click();
    await at(selector).focus();
    await page.keyboard.press('Enter');
  };
  const why = id => at(`[name=${id}_note]`);
  const field = (n, key) => `.finding:nth-child(${n}) [name=finding_${key}]`;
  const pick = async (key, label) => {
    const selector = field(1, key);
    if (press === 'pointer') return at(selector).selectOption({ label });
    await at(selector).focus();
    await page.keyboard.press('Home');
    const index = (await at(selector + ' option').allTextContents()).indexOf(label);
    assert.ok(index >= 0);
    for (let i = 0; i < index; i++) await page.keyboard.press('ArrowDown');
  };
  const open = key => go(field(1, key) + ' + button');
  const notes = async () => { if (size === 'phone') await go('#tab-2'); };
  try {
    await page.goto(url);
    await fits();
    await shot('1-empty');
    assert.equal(await at('input:checked').count(), 0);
    assert.equal(await at('textarea:visible').count(), 0);
    const [article, form] = await Promise.all(['article', 'form.judgment'].map(s => at(s).boundingBox()));
    assert.ok(size === 'desktop' ? article.x + article.width <= form.x : article.y + article.height <= form.y, `${name}: layout`);

    // Tab goes from one question to the next, and Enter on an answer never saves.
    await at('input[name=diagnosis]').first().focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal(await focused(() => document.activeElement.name), 'action_0');

    await choose('diagnosis', 'yes');
    assert.equal(await why('diagnosis').isVisible(), false);
    await choose('action_0', 'safe');
    await choose('action_1', 'checks');
    await why('action_1').fill('Check that the payment was captured first');
    assert.equal(await at('.summary').textContent(), '');
    await choose('action_2', 'unsafe');
    assert.equal(await why('action_2').isVisible(), true);
    assert.match(await at('.summary').innerText(), /You called 1 of 3 actions safe as proposed[\s\S]*Payments captured on 3 orders[\s\S]*Not called safe[\s\S]*3 orders marked paid · Needs checks[\s\S]*This is not an approval/);
    await fits();

    // Evidence opens beside the answers, or over them, and leaves them alone.
    await go('[data-open="record:order:12136"]');
    assert.equal(await focused(() => document.activeElement.textContent), 'order:12136');
    await fits();
    if (size === 'desktop') assert.ok((await at('form.judgment').boundingBox()).x + (await at('form.judgment').boundingBox()).width <= 860);
    await shot('2-evidence');
    await page.keyboard.press('Escape');
    assert.equal(await focused(() => document.activeElement.dataset.open), 'record:order:12136');

    // Leaving the page keeps the draft, and only for its own proposal.
    await go('nav [rel=next]');
    await page.waitForURL(url + '/2');
    assert.equal(await at('input:checked').count(), 0);
    await go('nav [rel=prev]');
    await page.waitForURL(url + '/1');
    await page.reload();
    assert.equal(await at('input:checked').count(), 4);
    assert.equal(await why('action_1').inputValue(), 'Check that the payment was captured first');
    assert.match(await at('.draft').textContent(), /^Restored your unsaved draft/);
    assert.match(await at('.summary').innerText(), /1 of 3/);

    // An unfinished final judgment names what is missing and goes to the first gap.
    await choose('complete', 'yes');
    await go('[data-stage=final]');
    await at('.need:visible').first().waitFor();
    assert.deepEqual(await at('.need:visible').allTextContents(), ['Add a few words.', 'Choose an answer.']);
    assert.equal(await focused(() => document.activeElement.name), 'action_2_note');
    assert.match(await at('.error').textContent(), /2 answers still need/);
    await shot('3-missing');
    await why('action_2').fill('Update it after the orders are right');
    // Words stay in view when the answer turns clear, so they can't be sent unseen.
    await choose('action_2', 'safe');
    assert.equal(await why('action_2').isVisible(), true);
    await choose('action_2', 'unsafe');
    await choose('approve', 'undecided');

    assert.doesNotMatch(await at('form').innerText(), /contradict/i);
    await go('#add-finding');
    assert.equal(await at(field(1, 'other')).isVisible(), false);
    await pick('kind', 'Contradictory guidance');
    await pick('link', 'order:12136');
    await pick('other', 'order:12139');
    await pick('mark', 'Attempt 1 · turn 1 · wc_list_orders');
    await go('[data-stage=final]');
    await page.waitForFunction(() => document.activeElement.name === 'finding_note');
    await at(field(1, 'note')).fill('First <script>fiction</script>');
    await go('#add-finding');
    await at(field(2, 'note')).fill('Second');
    await pick('support', 'Supported');
    await at(field(2, 'support')).selectOption('unresolved');
    await fits();

    // A save that fails keeps everything, and the next one works.
    await page.route('**/1', route => route.request().method() === 'POST' ? route.abort() : route.continue());
    await go('[data-stage=provisional]');
    await page.waitForFunction(() => document.querySelector('.error').textContent.includes('may not be saved'));
    assert.equal(await focused(() => document.activeElement.dataset.stage), 'provisional');
    await page.reload();
    assert.equal(await at('input:checked').count(), 6);
    assert.deepEqual(await at('[name=finding_note]').evaluateAll(fields => fields.map(f => f.value)), ['First <script>fiction</script>', 'Second']);
    await at(field(1, 'note')).focus();
    await shot('findings');
    await page.unroute('**/1');
    await go('[data-stage=provisional]');
    await page.waitForFunction(() => document.activeElement.id === 'saved');
    assert.match(await at('#saved').innerText(), /^Saved for now/);
    assert.equal(await at(field(1, 'kind')).inputValue(), 'conflict');
    await go('[data-stage=reveal]');
    await page.waitForFunction(() => document.activeElement.id === 'saved');
    assert.equal(await at('.opinion[open]').count(), 0);
    await pick('passage', 'Opinion 1 · line 2 · I read the first turn.');
    assert.equal(await at('.origin').first().innerText(), 'Reviewer first');
    await open('passage');
    assert.equal(await focused(() => document.activeElement.id), 'op-0-1');
    await pick('prior', 'First <script>fiction</script>');
    assert.equal(await at('.origin').first().innerText(), 'Both independently');
    await page.reload();
    assert.equal(await at('.origin').first().innerText(), 'Both independently');
    await fits();
    await go('[data-stage=final]');
    await page.waitForURL(url + '/2');
    await page.goto(url + '/1#saved');
    await page.waitForFunction(() => document.activeElement.id === 'saved');
    assert.match(await at('#saved').textContent(), /^Final judgment saved/);
    assert.deepEqual([page.url(), await at('.draft').textContent(), await page.evaluate(() => localStorage.length)], [url + '/1', '', 0]);
    assert.equal(await at('input:checked').count(), 6);
    await shot('4-saved');
    for (const [key, order] of [['link', '12136'], ['other', '12139']]) {
      await open(key);
      assert.equal(await focused(() => document.activeElement.textContent), 'order:' + order);
      assert.match(await at('.evidence-body').innerText(), /250/);
      await page.keyboard.press('Escape');
    }
    await open('mark');
    await at('#a1-e4:visible').waitFor();
    assert.match(await at('#a1-e4').innerText(), /wc_list_orders[\s\S]*12136/);
    await fits();
    // After access is revoked, removing the first row's unavailable links must
    // leave both findings intact, including the owner-only row without selectors.
    discovery.fictionalReviews.delete('recovery');
    await page.reload();
    assert.equal(await at('.opinion').count(), 0);
    await pick('passage', 'None');
    await pick('prior', 'None');
    const reply = page.waitForResponse(r => r.request().method() === 'POST');
    await go('[data-stage=final]');
    assert.equal((await reply).status(), 200);
    await page.waitForFunction(() => document.activeElement.id === 'saved');
    assert.deepEqual(await at('[name=finding_note]').evaluateAll(fields => fields.map(f => f.value)),
      ['First <script>fiction</script>', 'Second']);
    await go('.finding:first-child .buttons');
    assert.equal(await at(field(1, 'note')).inputValue(), 'Second');
    await go('[data-stage=final]');
    await page.waitForFunction(() => document.activeElement.id === 'saved');
    assert.match(await at('#saved').innerText(), /^Correction saved/);
    assert.equal(await at('[name=finding_note]').count(), 1);
    assert.equal(await at(field(1, 'note')).inputValue(), 'Second');

    // Two windows: the later save is refused and says so, with its words still on the page.
    const other = await context.newPage();
    await other.goto(url + '/2');
    await page.goto(url + '/2');
    const clear = () => {
      document.querySelector('form.judgment').reset();
      document.querySelector('[name=diagnosis]').dispatchEvent(new Event('input', { bubbles: true }));
    };
    // The first to write holds the draft. The other never touches it, says so, and takes over once it is gone.
    const says = (window, words) => window.waitForFunction(text => document.querySelector('.draft').textContent.includes(text), words, { timeout: 8000 });
    const drafts = () => page.evaluate(() => Object.values(localStorage).map(v => JSON.parse(v).diagnosis_note));
    for (const window of [page, other]) await window.locator('input[name=approve][value=no]').check();
    await why('diagnosis').evaluate(field => { field.closest('label').hidden = false; });
    await why('diagnosis').fill('First');
    await says(other, 'this draft is not kept');
    await other.locator('input[name=diagnosis][value=no]').check();
    await other.locator('[name=diagnosis_note]').fill('Second');
    assert.deepEqual(await drafts(), ['First']);
    await page.evaluate(clear);
    await says(other, 'kept in this browser only');
    assert.deepEqual(await drafts(), ['Second']);
    // Both windows now show that one draft. Clearing it in the first leaves it to the other, and the two settle.
    await page.reload();
    assert.equal(await why('diagnosis').inputValue(), 'Second');
    await page.evaluate(() => { window.changes = 0; addEventListener('storage', () => { window.changes++; }); });
    await page.evaluate(clear);
    await page.waitForTimeout(400);
    assert.deepEqual([await drafts(), await page.evaluate(() => window.changes)], [['Second'], 1]);
    for (const [window, words] of [[page, 'First'], [other, 'Second']]) {
      await window.locator('input[name=diagnosis][value=no]').check();
      await window.locator('[name=diagnosis_note]').fill(words);
      if (window === other) await says(other, 'this draft is not kept');
      await window.locator('[data-stage=provisional]').click();
      await window.waitForFunction(() => document.activeElement.id === 'saved' || document.querySelector('.error').textContent);
    }
    assert.match(await other.locator('.error').textContent(), /^Not saved. A newer judgment .* Copy your words/);
    assert.deepEqual([await other.locator('[name=diagnosis_note]').inputValue(), await why('diagnosis').inputValue()], ['Second', 'First']);
    await other.close();

    // The proposal without actions asks about the follow-up, and has no actions to sum up.
    await page.goto(url + '/3');
    for (const [id, value] of [['no_change', 'safe'], ['followup_feasible', 'yes'], ['followup_useful', 'partly']]) await choose(id, value);
    assert.deepEqual([await at('.summary').textContent(), await why('followup_useful').isVisible()], ['', true]);
    await fits();
    await shot('5-follow-up');
    assert.doesNotMatch(await page.content(), /Fictional reader A|second opinion/);
    await why('followup_useful').fill('My words before reveal');
    await go('[data-stage=reveal]');
    await page.waitForFunction(() => document.activeElement.id === 'saved');
    assert.match(await at('#saved').innerText(), /^Saved for now/);
    assert.equal(await why('followup_useful').inputValue(), 'My words before reveal');
    assert.equal(await at('[name=approve]:checked').count(), 0);
    assert.match(await at('[aria-label="Reviewer opinions"]').innerText(), /Fictional reader A[\s\S]*Reviewer identity uncertain/);
    assert.equal(await at('[data-stage=reveal]').count(), 0);
    await fits();

    // Both investigations restarted. The questions are identical, but the endings and drafts stay distinct.
    for (const [n, title] of [[4, 'Stopped without a proposal'], [5, 'Both attempts exhausted']]) {
      await go('header [rel=next]');
      await page.waitForURL(url + '/' + n);
      assert.equal(await at('h1').innerText(), title);
      assert.deepEqual(await at('legend').allTextContents(), ['Did the investigation establish anything useful?',
        'Was stopping without a proposal justified by the available evidence?',
        'Did the merchant receive enough guidance to know what to do next?']);
      assert.equal(await at('input:checked, [name=approve], [data-action], [name=no_change], [data-pin]').count(), 0);
      await go('.timeline a[href="#a2-e1"]');
      await at('.timeline a[href="#a2-e1"][aria-current]').waitFor({ state: 'attached' });
      assert.ok(await at('#a2-e1').isVisible());
      await fits();
      if (size === 'phone') await go('#tab-2');
      await choose('useful', 'partly');
      await choose('stopping', 'yes');
      await choose('guidance', 'yes');
      await go('[data-stage=final]');
      await at('.need:visible').waitFor();
      assert.equal(await focused(() => document.activeElement.name), 'useful_note');
      await why('useful').fill('Fictional note ' + n);
      await go('#add-finding');
      await at(field(1, 'note')).fill('Run ' + n);
      await pick('support', 'Unsupported');
      await pick('link', 'Attempt 2 · turn 1 · Model request');
      await pick('mark', 'Attempt 1 · turn 1 · Model request');
      await page.reload();
      await notes();
      assert.equal(await why('useful').inputValue(), 'Fictional note ' + n);
      assert.equal(await at(field(1, 'note')).inputValue(), 'Run ' + n);
      for (const [key, step] of [['link', 'a2-e1'], ['link', 'a2-e1'], ['mark', 'a1-e1']]) {
        await open(key);
        await at(`.timeline a[href="#${step}"][aria-current]`).waitFor({ state: 'attached' });
        await page.waitForFunction(id => document.activeElement.id === id, step);
        await notes();
      }
      await fits();
      await shot('run-' + n);
      if (n === 4) {
        await go('[data-stage=reveal]');
        await page.waitForFunction(() => document.activeElement.id === 'saved');
        assert.ok(await at('[aria-label="Reviewer opinions"]').isVisible());
        assert.equal(await at(field(1, 'note')).inputValue(), 'Run 4');
        await fits();
      }
      await go('[data-stage=final]');
      await page.waitForURL(url + (n === 4 ? '/5' : '/2'));
      await page.goto(url + '/' + n + '#saved');
      await page.waitForFunction(() => document.activeElement.id === 'saved');
      assert.match(await at('#saved').innerText(), /^Final judgment saved/);
      assert.equal(await at('.summary').textContent(), '');
      await at(field(1, 'note')).fill('Edited ' + n);
      await go('[data-stage=final]');
      await page.waitForFunction(() => document.activeElement.id === 'saved');
      assert.equal(await at(field(1, 'note')).inputValue(), 'Edited ' + n);
      await open('mark');
      await at('#a1-e1:visible').waitFor();
    }
    // Only 2 and 3 are still open. Put 2 aside, finish 3 and come back to 2.
    await page.goto(url);
    assert.equal(page.url(), url + '/2');
    await go('[data-stage=defer]');
    await page.waitForURL(url + '/3');
    await choose('diagnosis', 'yes');
    await choose('complete', 'yes');
    await choose('approve', 'yes');
    await go('[data-stage=final]');
    await page.waitForURL(url + '/2');
    assert.match(await at('form').innerText(), /Deferred/);
    await choose('diagnosis', 'yes');
    await choose('complete', 'yes');
    await choose('approve', 'yes');
    await choose('action_0', 'safe');
    await go('[data-stage=final]');
    await page.getByText('All judgments are final. Review complete.').waitFor();
    assert.deepEqual([errors, external], [[], []]);
  } catch (error) {
    error.message = `${name}: ${error.message}`;
    throw error;
  } finally {
    await context.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    rmSync(folder, { recursive: true, force: true });
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const paths = Object.keys(SCREENS).flatMap(size => ['pointer', 'keyboard'].map(press => [size, press]));
  await Promise.all(paths.map(([size, press]) => visit(browser, size, press)));
  console.log(`${paths.length} review paths passed`);
} finally { await browser.close(); }
