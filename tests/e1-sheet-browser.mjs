// Optional real-browser companion to tests/e1-sheet-labels.test.mjs, on invented files. Run with
// node tests/e1-sheet-browser.mjs [folder for screenshots] where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inventedPhase2 } from './fixtures/e1-phase-2-files.mjs';
import { sheetPanel } from './fixtures/e1-sheet-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.argv[2], CHANGED = 'changed by you in the panel', UNSTATED = 'from the sheet, author not stated';
const browser = await chromium.launch({ channel: 'chrome' });

async function visit(size, width, height) {
  const folder = mkdtempSync(join(tmpdir(), 'sheet-ui-')), invented = await inventedPhase2(folder), panel = await sheetPanel(invented);
  const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  const label = (row, part) => page.locator('.finding').nth(row).locator(`[data-part=${part}]`).textContent();
  const answer = id => page.locator(`[data-question=${id}] .from`).textContent();
  const shot = async name => { if (shots) await page.screenshot({ path: join(shots, `${size}-${name}.png`), fullPage: true }); };
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size}: sideways scroll`);
  try {
    await page.goto(panel.url + '/1');
    assert.equal(await answer('diagnosis'), `Answer: you answered, 2027-01-01 · Words: ${UNSTATED}`);
    assert.equal(await answer('complete'), 'Answer: from your judgment');
    assert.deepEqual([await label(0, 'match'), await label(1, 'match'), await label(0, 'kind')],
      ['Credit: match decided by Claude, delegated 2026-12-31', 'Credit: you answered, 2027-01-01: "keep it"', '']);
    await page.locator('.sheet summary').focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.getByText('most of these were drafted by an invented AI').isVisible());
    await fits();
    await shot('filled');

    // Labels follow each edit, and go back when the edit is undone.
    await page.locator('[name=complete][value=no]').check();
    await page.locator('[name=complete_note]').fill('My doubt');
    assert.equal(await answer('complete'), `Answer: ${CHANGED} · Words: ${CHANGED}`);
    const words = page.locator('.finding textarea').nth(1);
    await words.fill('Reworded');
    assert.equal(await label(1, 'note'), CHANGED);
    await words.fill('Second invented note');
    assert.equal(await label(1, 'note'), UNSTATED);
    await page.locator('.finding [name=finding_support]').nth(1).selectOption('unresolved');
    assert.deepEqual([await label(1, 'support'), await label(1, 'link')], [CHANGED, UNSTATED]);
    await page.locator('.finding').nth(0).getByRole('button', { name: /remove/i }).click();
    assert.equal(await page.locator('.removed').textContent(), 'Removed by you: 1.1');
    await page.locator('#add-finding').click();
    await page.locator('.finding textarea').nth(1).fill('My own finding');
    assert.equal(await label(1, 'note'), 'added by you in the panel');

    // An unsaved draft keeps the sheet numbers, so the labels are the same after a reload.
    await words.fill('My own finding, reworded');
    await page.locator('.finding textarea').nth(0).fill('Mine now');
    await page.reload();
    assert.deepEqual([await label(0, 'note'), await label(0, 'match'), await label(1, 'note')],
      [CHANGED, 'Credit: you answered, 2027-01-01: "keep it"', 'added by you in the panel']);
    assert.equal(await page.locator('.removed').textContent(), 'Removed by you: 1.1');
    await fits();
    await shot('edited');
    await page.getByRole('button', { name: 'Save for now' }).click();
    await page.waitForFunction(() => document.body.textContent.includes('This form started from your sheet.'));
    const db = new DatabaseSync(invented.files.judgments, { readOnly: true });
    const { labels } = JSON.parse(db.prepare('SELECT data FROM judgments_v1 ORDER BY revision DESC LIMIT 1').get().data);
    db.close();
    assert.deepEqual([labels.answers.complete, labels.findings.map(f => f.sheet), labels.removed],
      [{ answer: CHANGED, note: CHANGED }, ['1.2', null], ['1.1']]);
    assert.deepEqual([await label(0, 'note'), await label(1, 'note')], [labels.findings[0].note, labels.findings[1].finding]);

    await page.goto(panel.url + '/2');
    assert.ok(!(await page.content()).includes('Invented note'));
    assert.deepEqual(errors, []);
    console.log(`${size}: passed`);
  } finally {
    await context.close();
    await panel.stop();
    rmSync(folder, { recursive: true, force: true });
  }
}
try { await Promise.all([visit('desktop', 1280, 800), visit('phone', 390, 844)]); } finally { await browser.close(); }
