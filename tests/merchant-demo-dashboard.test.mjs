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
// The page as the browser shows it in one state: without the elements that name other states, or without those that `gone` names.
const inState = (page, state, gone = tag => { const states = tag.match(/ data-in="(.*?)"/)?.[1].split(' '); return states && !states.includes(state); }) => {
  let out = '', depth = 0;
  for (const [token, close, name] of page.matchAll(/<(\/?)([a-z][a-z0-9]*)[^>]*>|[^<]+|</g)) {
    if (depth ? name && name !== 'hr' : name && !close && gone(token)) depth += close ? -1 : 1;
    else if (!depth) out += token;
  }
  return out;
};
const store = (n, page = html, state = 'open') => inState(page.match(new RegExp(`<article data-store="${n}".*?</article>`, 's'))[0], state);
const says = (n, state, page) => words(store(n, page, state));
const part = (page, name) => page.match(new RegExp(`<${name}[ >].*?</${name.split(' ')[0]}>`, 's'))[0];
const rows = page => [...part(page.slice(page.indexOf('<div class="scroll"')), 'tbody').matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(m => m[1]));
const paise = text => Math.round(Number(text.replace(/[₹,]/g, '')) * 100);

test('both stores are on the page, the first one showing, and the list says how each is doing', () => {
  assert.deepEqual([...html.matchAll(/<article data-store="(\d)" data-opens="[^"]*" aria-label="(.*?)"( hidden)?>/g)].map(m => [m[1], m[2], !!m[3]]), [['0', 'First store', false], ['1', 'Second store', true]]);
  assert.equal(words(part(inState(html, 'open'), 'nav')), 'CrossSignal First store Down 26% on 18 Nov Needs your decision Second store Down 34% on 18 Nov Nothing to approve');
  // What the server hides is what the page hides before anyone decides, so nothing jumps when its script starts.
  assert.equal(inState(html, '', tag => / data-in="[^"]*" hidden/.test(tag)), inState(html, 'open'));
  assert.match(words(store(0)), /^Store revenue is down 26% First store at the alert, 18 Nov, 15:00 IST At the alert 18 Nov, 15:00 48 hours later 20 Nov, 15:00 48 hours later opens if you approve. Last 24 hours ₹3,32,831 A week earlier ₹4,48,073 Paid orders 58 was 73 Paid, not counted ₹27,247 7 orders /);
  assert.match(words(store(1)), /^Store revenue is down 34% Second store at the alert, 19 Nov, 00:00 IST At the alert 19 Nov, 00:00 48 hours later 21 Nov, 00:00 Last 24 hours ₹2,58,805 A week earlier ₹3,93,403 Paid orders 39 was \d+ /);
});

test('the table has each day’s exact figures, and each day says the same in its label', () => {
  for (const state of ['open', 'approve', 'later']) stores().forEach(({ history, branches }, n) => {
    const days = [...history.days, ...(state === 'later' ? (branches.approve ?? branches.monitor).days : [])], page = store(n, html, state);
    const table = rows(page), labels = [...page.matchAll(/class="day[ "][^>]* aria-label="([^"]*)" data-says="([^"]*)"/g)];
    assert.deepEqual(table.map(row => [paise(row[1]), paise(row[2])]), days.map(day => [day.revenue_paise, day.week_before.revenue_paise]));
    assert.equal(labels.length, state === 'later' ? 9 : 7);
    labels.forEach(([, label, shown], i) => {
      assert.equal(label, `${shown.replaceAll('\n', '. ')}.`);
      const [counted, before] = [label.match(/^(\S+) counted/), label.match(/(\S+) a week earlier/)].map(m => paise(m[1]));
      assert.ok(Math.abs(counted - days[i].revenue_paise) <= 50 && Math.abs(before - days[i].week_before.revenue_paise) <= 50, label);
      const { orders, paise: worth } = days[i].stuck ?? { orders: 0 };
      if (orders) assert.ok(label.includes(`₹${Math.round(worth / 100).toLocaleString('en-IN')} paid, but not counted (${orders} orders)`), label);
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

const FIRST_LIMITS = 'More orders could get stuck The connection to Razorpay is not repaired. It does not prove the drop is solved ₹87,994 stays unexplained. The proof is a report The payment records were not opened.';
const card = (n, state, page) => words(part(store(n, page, state), 'section class="card"'));
test('approving asks once more with every order and its worth, and no limit of the fix is hidden before it or after', () => {
  assert.equal(card(0, 'open'), `Mark 7 orders as paid? Customers have already paid ₹27,247 for them. Nobody is charged again. ${FIRST_LIMITS} Approve Reject`);
  const { proposal } = stores()[0], asking = card(0, 'asking');
  assert.ok(asking.startsWith('Approve these 7 orders, worth ₹27,247? Order '));
  assert.deepEqual([...asking.matchAll(/Order (\d+) (₹[\d,.]+)/g)].map(m => [Number(m[1]), paise(m[2])]), proposal.orders.map(o => [o.id, o.paise]));
  assert.ok(asking.endsWith(`Total ₹27,247.47 ${FIRST_LIMITS} Yes, mark 7 orders as paid Go back`));
  assert.equal(card(0, 'approve'), '7 orders are now marked as paid Your store now counts ₹27,247 that customers had already paid. It counts from the hour you approved, so the figures for 18 Nov stay as they were. The connection to Razorpay is still not repaired This fix left it out. This does not mean that your store’s revenue is back See 48 hours later Start again');
  assert.match(card(0, 'reject'), /^You rejected the fix, so nothing was changed This incident is closed\. 7 orders worth ₹27,247 are still marked as unpaid in your store .* Start again$/);
  assert.match(card(1, 'open'), /^Change nothing and keep watching .* ₹1,34,598 of the drop stays unexplained No record proves what caused it\. See 48 hours later$/);
  assert.doesNotMatch(card(1, 'open'), /Approve|Reject/);
});

test('the figures and the parts of the gap say what a decision changed, and a rejection changes none', () => {
  const figures = state => words(part(store(0, html, state), 'dl')), gap = state => words(part(store(0, html, state), 'section class="gap"'));
  assert.match(figures('approve'), /Last 24 hours ₹3,32,831 .* Paid, not counted ₹0 was ₹27,247$/);
  assert.deepEqual([figures('reject'), gap('reject')], [figures('open'), gap('open')]);
  assert.match(gap('approve'), /^Where the missing ₹1,15,241 went on 18 Nov Counted since you approved ₹27,247 Confirmed Unexplained ₹87,994 Unknown$/);
  // The label of the alert's own day says the same.
  assert.match(store(0, html, 'approve'), /₹27,247 counted since you approved/);
});

test('48 hours later leads with the paid orders that are stuck, and shows both comparisons and no cause', () => {
  assert.match(says(0, 'later'), /^59 paid orders are stuck Customers paid ₹6,46,277 for them, and your store does not count it\. First store 48 hours later, 20 Nov, 15:00 IST .*? Paid, not counted ₹6,46,277 Last 24 hours ₹3,36,257 A week earlier ₹4,39,591 Average of 2 earlier weeks ₹3,00,384 /);
  assert.match(says(1, 'later'), /^No paid orders are stuck, and revenue is back Second store 48 hours later, 21 Nov, 00:00 IST /);
  assert.match(card(0, 'later'), /^Compared with usual, revenue is back 19 Nov 20 Nov Counted ₹2,23,447 ₹3,36,257 Paid, but not counted ₹3,41,957 32 orders ₹3,04,320 27 orders Against the average of 2 earlier weeks −2\.61% \+11\.94% Against one week earlier −15\.95% −23\.51% /);
  assert.match(card(0, 'later'), /19 Nov includes ₹27,247 from the 7 orders you approved\. The connection to Razorpay is still not repaired This fix left it out\. Nothing shows that the fix is why revenue is back Start again$/);
  assert.match(card(1, 'later'), /Nothing shows that the drop’s cause has gone Nothing in your store was changed\.$/);
  // Only what has a follow-up can open that view.
  assert.deepEqual([...html.matchAll(/data-opens="(.*?)"/g)].map(m => m[1]), ['approve later', 'open later']);
});

test('the activity is a dated list, newest first, that grows with what was done', () => {
  const activity = (n, state) => [...part(store(n, html, state), 'section class="activity"').matchAll(/<li.*?<time datetime="(.*?)">(.*?)<\/time><div><b>(.*?)<\/b>/g)].map(m => m.slice(1));
  const titles = (n, state) => activity(n, state).map(([, shown, title]) => `${shown}: ${title}`);
  const before = ['18 Nov: An AI investigated, in 5 checks', '18 Nov, 15:00: Store revenue was down 26%'];
  assert.deepEqual(['open', 'approve', 'reject'].map(state => titles(0, state)), [['18 Nov: Waiting for your decision', ...before], ['18 Nov: You approved the fix', ...before], ['18 Nov: You rejected the fix', ...before]]);
  assert.deepEqual(titles(0, 'later'), ['20 Nov, 15:00: The 48-hour check: 59 paid orders are stuck', '20 Nov, 15:00: The store counted ₹3,36,257 in 24 hours', '19 Nov, 15:00: The store counted ₹2,23,447 in 24 hours', '18 Nov: You approved the fix', ...before]);
  assert.deepEqual(titles(1, 'open'), ['19 Nov: An AI investigated, in 5 checks', '19 Nov, 00:00: Store revenue was down 34%']);
  for (const n of [0, 1]) { const at = activity(n, 'later').map(([when]) => when); assert.deepEqual(at, at.toSorted().reverse()); }
});

test('stuck orders in a store with nothing to approve have their colour explained, and a repair is still said 48 hours later', () => {
  const [first, second] = stores(), { approve } = first.branches, { monitor } = second.branches, now = second.alert.now;
  const stuck = { orders: 1, paise: 500000, list: [{ id: 1, placed_at: now - 60, paise: 500000 }] }, days = monitor.days.map((day, i) => i ? day : { ...day, stuck });
  const page = dashboardHtml([{ ...first, branches: { ...first.branches, approve: { ...approve, connection_repaired: true } } }, { ...second, branches: { monitor: { ...monitor, newly_stuck: stuck, days } } }]);
  assert.match(says(1, 'later', page), /^1 paid order is stuck Customers paid ₹5,000 for it, .* Unexplained Paid, but not counted Each day .* on the day it was placed, or on the first day after the alert if that was earlier\./);
  for (const state of ['approve', 'later']) assert.match(card(0, state, page), /The connection to Razorpay was repaired\./);
});

test('a verdict that revenue is not back is never put as good news', () => {
  const [first, second] = stores(), { monitor } = second.branches, revenue = { fixed: 'uncertain', reason: 'sale_week' };
  const page = dashboardHtml([first, { ...second, branches: { monitor: { ...monitor, revenue } } }]);
  assert.match(says(1, 'later', page), /^No paid orders are stuck, but it is unclear if revenue is back /);
  assert.match(card(1, 'later', page), /A sale was running.* Nothing in your store was changed$/);
});

test('the notice comes first, and the page is made only from recordings whose follow-up was simulated', () => {
  assert.match(html, /<body><div class="strip" role="region" aria-label="What is real">/);
  assert.match(words(part(html, 'details')), /^Simulated stores\. Recorded AI investigations\. No real money moves\. What is real\? .*No AI runs while you are here.*did not all end the same way.*prepared beforehand in a simulator.*made up\.$/);
  const [first] = stores(), { branches } = first;
  for (const incidents of [[first], [first, read(EXAMPLE)], [first, { ...first, history: null }], [first, { ...first, branches: { ...branches, reject: null } }],
    [first, { ...first, branches: { ...branches, approve: { ...branches.approve, days: null } } }], [first, { ...first, branches: { ...branches, approve: { ...branches.approve, changed: 'some' } } }]]) assert.throws(() => dashboardHtml(incidents), /two recorded incidents, each with its history/);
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
