import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GET } from '../app/runs/merchant/dashboard/route.ts';
import { dashboardHtml } from '../merchant-demo/dashboard.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { EXAMPLE } from '../scripts/merchant-demo-example.mjs';
import { INCIDENTS } from '../scripts/merchant-demo-recorded.mjs';
import { reachedFrom } from './helpers/import-walk.mjs';
import { publicReplayGate } from '../worker/public-replay.mjs';

const read = file => readIncident(JSON.parse(readFileSync(file, 'utf8'))), stores = () => [read(INCIDENTS.first.file), read(INCIDENTS.second.file)];
const html = dashboardHtml(stores()), words = part => part.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const store = (n, page = html) => page.match(new RegExp(`<article data-store="${n}".*?</article>`, 's'))[0];
const part = (page, name) => page.match(new RegExp(`<${name}[ >].*?</${name.split(' ')[0]}>`, 's'))[0];
const rows = page => [...part(page, 'tbody').matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(m => m[1]));
const paise = text => Math.round(Number(text.replace(/[₹,]/g, '')) * 100);

test('both stores are on the page, the first one showing, and the list says how each is doing', () => {
  assert.deepEqual([...html.matchAll(/<article data-store="(\d)" aria-label="(.*?)"( hidden)?>/g)].map(m => [m[1], m[2], !!m[3]]), [['0', 'First store', false], ['1', 'Second store', true]]);
  assert.equal(words(part(html, 'nav')), 'CrossSignal First store Down 26% on 18 Nov Second store Down 34% on 18 Nov');
  assert.match(words(store(0)), /^Store revenue is down 26% First store at the alert, 18 Nov, 15:00 IST Last 24 hours ₹3,32,831 A week earlier ₹4,48,073 Paid orders 58 was \d+ /);
  assert.match(words(store(1)), /^Store revenue is down 34% Second store at the alert, 19 Nov, 00:00 IST Last 24 hours ₹2,58,805 A week earlier ₹3,93,403 Paid orders 39 was \d+ /);
});

test('the table has each day’s exact figures, and each day says the same in its label', () => {
  stores().forEach(({ history: { days } }, n) => {
    const table = rows(store(n)), labels = [...store(n).matchAll(/class="day[ "][^>]* aria-label="([^"]*)" data-says="([^"]*)"/g)];
    assert.deepEqual(table.map(row => [paise(row[1]), paise(row[2])]), days.map(day => [day.revenue_paise, day.week_before.revenue_paise]));
    assert.equal(labels.length, 7);
    labels.forEach(([, label, shown], i) => {
      assert.equal(label, `${shown.replaceAll('\n', '. ')}.`);
      const [counted, before] = [label.match(/^(\S+) counted/), label.match(/(\S+) a week earlier/)].map(m => paise(m[1]));
      assert.ok(Math.abs(counted - days[i].revenue_paise) <= 50 && Math.abs(before - days[i].week_before.revenue_paise) <= 50, label);
    });
  });
  assert.deepEqual(rows(store(0)).map(row => [row[0], row[3]]), [['12 Nov', '+37.75%'], ['13 Nov', '+172.74%'], ['14 Nov', '+27.51%'], ['15 Nov', '−36.48%'],
    ['16 Nov', '−3.22%'], ['17 Nov', '+80.55%'], ['18 Nov', '−25.72%']]);
  // The table and the chart call a day by one name, also where it ends at midnight.
  for (const n of [0, 1]) assert.deepEqual(rows(store(n)).map(row => row[0]), [...store(n).matchAll(/<\/div><span>(.*?)<\/span><\/div>/g)].map(m => m[1]));
});

test('every day past the alert line is marked, and the page says it did not investigate the other one', () => {
  const marks = page => [...page.matchAll(/<em [^>]*>(.*?)<\/em><\/div><span>|<em [^>]*>(.*?)<\/em>/g)].map(m => m[1] ?? m[2]);
  assert.deepEqual([marks(store(0)), marks(store(1))].map(m => m.length), stores().map(({ history }) => history.days.filter(day => day.crossed).length));
  assert.deepEqual(marks(store(0)), ['−36%', '−26%']);
  for (const [n, ends] of [[0, '15:00'], [1, 'midnight']]) assert.ok(words(store(n)).includes(`Each day is the 24 hours that end at ${ends}. A day that is 25% or more down is marked. This demo did not investigate 15 Nov.`));
});

test('the parts of the gap add up to it, and nothing unexplained is left out', () => {
  assert.match(words(part(store(0), 'section class="gap"')), /^Where the missing ₹1,15,241 went on 18 Nov Paid, but not counted ₹27,247 Confirmed Unexplained ₹87,994 Unknown$/);
  assert.match(words(part(store(1), 'section class="gap"')), /^Where the missing ₹1,34,598 went on 18 Nov Unexplained ₹1,34,598 Unknown$/);
  stores().forEach(({ alert }, n) => assert.equal([...store(n).matchAll(/style="flex:(\d+)"/g)].reduce((sum, m) => sum + Number(m[1]), 0), alert.gap_paise));
  // Money that cannot be placed is a part of its own, and is never called confirmed.
  const [first, second] = stores(), gap = { ...first.gap, untimed_paise: 1000000, unexplained_paise: first.gap.unexplained_paise - 1000000 };
  assert.match(words(part(store(0, dashboardHtml([{ ...first, gap }, second])), 'section class="gap"')), /Paid, but perhaps not on this day ₹10,000 Unknown Unexplained ₹77,994 Unknown$/);
});

test('a day with no week before it to compare with says so, and is not a drop', () => {
  const [first, second] = stores(), days = first.history.days.map((day, i) => i ? day : { ...day, week_before: { revenue_paise: 0, paid_orders: 0 }, below_pct: null });
  assert.equal(rows(store(0, dashboardHtml([{ ...first, history: { ...first.history, days } }, second])))[0][3], 'none');
});

test('the notice comes first, and the page is made only from recordings whose follow-up was simulated', () => {
  assert.match(html, /<body><div class="strip" role="region" aria-label="What is real">/);
  assert.match(words(part(html, 'details')), /^Simulated stores\. Recorded AI investigations\. No real money moves\. What is real\? .*No AI runs while you are here.*did not all end the same way.*made up\.$/);
  const [first] = stores();
  for (const incidents of [[first], [first, read(EXAMPLE)], [first, { ...first, history: null }]]) assert.throws(() => dashboardHtml(incidents), /two recorded incidents, each with its history/);
});

test('the route serves the page to a read only, and it asks for nothing and reads no file or key', async () => {
  const gate = method => publicReplayGate(new Request('https://crosssignal.example.workers.dev/runs/merchant/dashboard', { method }));
  assert.equal(gate('GET'), null);
  assert.equal(gate('POST').status, 405);
  const response = GET();
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(await response.text(), html);
  assert.doesNotMatch(html, /@import|<link|<img|src="|url\((?!data:font\/woff2)/);
  const reached = reachedFrom('app/runs/merchant/dashboard/route.ts');
  assert.ok(reached.includes('merchant-demo/dashboard.mjs'), 'the walk follows imports');
  // The one that can read a file does so only when loadDaily is called, and the page never calls it.
  assert.deepEqual(reached.filter(file => /node:fs/.test(readFileSync(file, 'utf8'))), ['db/benchmark/ga4-daily.mjs']);
  assert.deepEqual(reached.filter(file => /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|process\.env/.test(readFileSync(file, 'utf8'))), []);
});

test('the page holds nothing private about a run', () => {
  assert.doesNotMatch(html, /deepseek|nebius|sha256|[0-9a-f]{64}|\bevt_|\bpay_|\border_/i);
});
