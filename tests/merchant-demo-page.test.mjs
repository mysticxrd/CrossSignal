import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GET } from '../app/runs/merchant/route.ts';
import { readIncident } from '../merchant-demo/incident.mjs';
import { demoHtml } from '../merchant-demo/page.mjs';
import { EXAMPLE } from '../scripts/merchant-demo-example.mjs';
import { publicReplayGate } from '../worker/public-replay.mjs';

const page = (edit = () => {}) => { const raw = JSON.parse(readFileSync(EXAMPLE, 'utf8')); edit(raw); return demoHtml(readIncident(raw)); };
const screen = (html, name) => html.match(new RegExp(`<section data-screen="${name}".*?</section>`, 's'))[0];
const goes = html => [...html.matchAll(/data-go="([\w-]+)"/g)].map(m => m[1]);
const words = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('the alert shows the incident’s own figures, in rupees and store time', () => {
  const alert = words(screen(page(), 'alert'));
  for (const text of ['revenue is down 32%', '₹68,000', '₹1,00,000', '₹32,000 less', 'raised at 25%', '2026-12-03 14:00 IST to 2026-12-04 14:00 IST',
    '2026-11-26 14:00 IST to 2026-11-27 14:00 IST']) assert.ok(alert.includes(text), text);
});

test('another alert’s figures replace every one of them', () => {
  // Changed after reading: the reader refuses an alert that disagrees with its evidence, and only the display is under test.
  const incident = readIncident(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  const alert = words(screen(demoHtml({ ...incident, alert: { ...incident.alert, dip_revenue_paise: 6800000, comparison_revenue_paise: 12500050,
    gap_paise: 5700050, gap_pct: 45.6, threshold_pct: 30 } }), 'alert'));
  for (const text of ['down 45.6%', '₹1,25,000.50', '₹57,000.50 less', 'raised at 30%']) assert.ok(alert.includes(text), text);
  assert.doesNotMatch(alert, /32%|₹1,00,000/);
});

test('the disclosure comes first on the page and follows the kind of data', () => {
  const strip = html => words(html.slice(html.indexOf('<main>'), html.indexOf('data-screen="alert"')));
  assert.match(strip(page()), /Simulated store .* No AI ran\. .* written by hand .* No real money moves\./);
  const recorded = strip(page(raw => { raw.source.investigation = { kind: 'recorded', model: '<b>example', recorded_on: '2026-12-20', log_sha256: 'a'.repeat(64) }; }));
  assert.match(recorded, /AI investigation by &lt;b&gt;example, recorded 2026-12-20/);
  assert.doesNotMatch(recorded, /No AI ran/);
});

test('it opens on the alert, whose one button leads to the first check and gives nothing away', () => {
  const html = page(), alert = screen(html, 'alert');
  assert.deepEqual([...html.matchAll(/data-screen="([\w-]+)"( hidden)?/g)].map(m => [m[1], !!m[2]]), [['alert', false],
    ...['check-1', 'check-2', 'check-3', 'check-4', 'findings'].map(name => [name, true])]);
  assert.deepEqual(goes(alert), ['check-1']);
  assert.doesNotMatch(alert + html.match(/<title>.*<\/title>/)[0], /six|unpaid|razorpay|webhook/i);
});

test('the checks replay in order, each with a way on, back and to the findings', () => {
  const html = page(), { steps } = JSON.parse(readFileSync(EXAMPLE, 'utf8'));
  assert.deepEqual(steps.map((_, i) => goes(screen(html, `check-${i + 1}`))),
    [['check-2', 'findings', 'alert'], ['check-3', 'findings', 'check-1'], ['check-4', 'findings', 'check-2'], ['findings', 'check-3']]);
  steps.forEach((step, i) => {
    const text = words(screen(html, `check-${i + 1}`));
    for (const part of [`Replay · check ${i + 1} of 4`, step.checked, step.why, step.learned]) assert.ok(text.includes(part), part);
  });
  // An investigation of one check has nothing to skip.
  assert.deepEqual(goes(screen(page(raw => { raw.steps.length = 1; }), 'check-1')), ['findings', 'alert']);
});

test('the findings keep every check readable, and none appears without how certain it is', () => {
  const findings = words(screen(page(), 'findings')), { steps } = JSON.parse(readFileSync(EXAMPLE, 'utf8'));
  let at = 0;
  for (const text of ['Confirmed: Six orders', 'Confirmed: Together', 'Likely: The store', 'Unknown: Why the other', ...steps.flatMap(s => [s.checked, s.why, s.learned])]) {
    at = findings.indexOf(text, at);
    assert.notEqual(at, -1, `${text} is missing or out of order`);
  }
});

test('the public gate serves the page to a read and refuses anything else', async () => {
  const gate = method => publicReplayGate(new Request('https://crosssignal.example.workers.dev/runs/merchant', { method }));
  assert.equal(gate('GET'), null);
  assert.equal(gate('HEAD'), null);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(gate(method).status, 405, method);
  const response = GET();
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(await response.text(), page());
});
