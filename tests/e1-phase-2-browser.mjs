// Optional real-browser companion to tests/e1-phase-2-panel.test.mjs, on invented files. Run with
// node tests/e1-phase-2-browser.mjs where Playwright and Chrome are available.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, openPanel } from '../scripts/e1-phase-2.mjs';
import { PLANTED } from './fixtures/e1-judgment-host.mjs';
import { inventedPhase2 } from './fixtures/e1-phase-2-files.mjs';
import { stopped } from './fixtures/e1-sheet-host.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const folder = mkdtempSync(join(tmpdir(), 'phase-2-ui-')), { files, runs, discover } = await inventedPhase2(folder);
const start = port => openPanel(['--open', /^Fingerprint (\w+)$/m.exec(main([], { files, discover }))[1]], { files, discover, port });
const originals = () => [files.owner, files.reviewer, files.commitment, ...runs.map(r => r.path)].map(path => readFileSync(path, 'base64'));
const before = originals(), sheet = readFileSync(files.sheet, 'utf8');
let { server, url } = await start(0);
const port = Number(new URL(url).port), browser = await chromium.launch({ channel: 'chrome' });
const restart = async () => { await stopped(server); ({ server, url } = await start(port)); };
try {
  const page = await browser.newPage(), errors = [], note = page.locator('[name=diagnosis_note]');
  const draft = () => page.locator('.draft').textContent(), press = name => page.getByRole('button', { name }).click();
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));

  // Nothing is revealed until the owner asks.
  await page.goto(url + '/2');
  assert.equal(await note.count(), 0);
  await press('Reveal both reviews');
  await note.waitFor();
  assert.equal(await note.inputValue(), 'Invented doubt');

  // Typed but not saved. Saving without the panel loses nothing, and the words are back after a restart.
  await note.fill('My unsaved words');
  await assert.rejects(start(port), /already open/);
  await stopped(server);
  await press('Save for now');
  await page.getByText('No reply, so this may not be saved.').waitFor();
  ({ server, url } = await start(port));
  await page.goto(url + '/2');
  assert.equal(await note.inputValue(), 'My unsaved words');
  assert.match(await draft(), /^Restored your unsaved draft/);

  // A corrected sheet is never hidden by edits made on the old one, and the old page can no longer be saved.
  writeFileSync(files.sheet, sheet.replaceAll('Invented doubt', 'Corrected doubt'));
  await restart();
  await press('Save for now');
  await page.getByText('This page is out of date.').waitFor();
  await page.goto(url + '/2');
  assert.equal(await note.inputValue(), 'Corrected doubt');
  assert.equal(await page.locator('[data-question=diagnosis] .from').textContent(), 'Answer: you answered, 2027-01-01 · Words: from the sheet, author not stated');
  assert.match(await draft(), /another version of your sheet are not shown/);
  writeFileSync(files.sheet, sheet);
  await restart();
  await page.goto(url + '/2');
  assert.equal(await note.inputValue(), 'My unsaved words');

  await press('Save for now');
  await page.waitForFunction(() => document.activeElement.id === 'saved');
  await restart();
  await page.goto(url + '/2');
  assert.deepEqual([await note.inputValue(), await draft(), await page.evaluate(() => localStorage.length)], ['My unsaved words', '', 0]);
  assert.ok(!(await page.content()).includes(PLANTED));
  assert.equal((await page.goto(url + '/outcomes')).status(), 404);
  assert.deepEqual(originals(), before);
  assert.deepEqual(errors, []);
  console.log('passed');
} finally {
  await browser.close();
  await stopped(server);
  rmSync(folder, { recursive: true, force: true });
}
