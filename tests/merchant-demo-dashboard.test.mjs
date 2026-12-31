import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GET } from '../app/runs/merchant/route.ts';
import { GET as GET_SECOND } from '../app/runs/merchant/second/route.ts';
import { dashboardHtml } from '../merchant-demo/dashboard.mjs';
import { readIncident } from '../merchant-demo/incident.mjs';
import { EXAMPLE } from '../scripts/merchant-demo-example.mjs';
import { drifted } from '../scripts/merchant-demo-explorer.mjs';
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
  assert.match(words(store(0)), /^Store revenue is down 26% ₹1,15,241 less than a week earlier, in the 24 hours to 18 Nov, 15:00 IST At the alert 18 Nov, 15:00 48 hours later 20 Nov, 15:00 48 hours later opens if you approve. A week earlier ₹4,48,073 /);
  assert.match(words(store(1)), /^Store revenue is down 34% ₹1,34,598 less than a week earlier, in the 24 hours to 19 Nov, 00:00 IST At the alert 19 Nov, 00:00 48 hours later 21 Nov, 00:00 A week earlier 64 orders /);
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

// The rows that open the page: what each says, and the share of the scale that each part of it is drawn at.
const books = (n, state = 'open', page = html) => words(part(store(n, page, state), 'ol class="books"'));
const drawn = (n, state = 'open', page = html) => [...part(store(n, page, state), 'ol class="books"').matchAll(/<div class="track".*?<\/div>/g)].map(([track]) => [...track.matchAll(/<i class="(.*?)" style="width:(.*?)%"/g)].map(m => [m[1], Number(m[2])]));
const shares = (whole, ...rows) => rows.map(row => row.map(([name, amount]) => [name, Number((amount * 100 / whole).toFixed(2))]));
test('the page opens with a week earlier, what Razorpay took and what the store counted, each less a part that is named', () => {
  assert.equal(books(0), 'A week earlier ₹4,48,073 73 orders Razorpay took ₹3,60,079 ₹87,994 less than a week earlier, unexplained Your store counted ₹3,32,831 58 orders ₹27,247 paid, but not counted: 7 orders');
  // The second store's evidence has no total from Razorpay in rupees, so its rows compare orders.
  assert.equal(books(1), 'A week earlier 64 orders ₹3,93,403 Razorpay took 39 payments 25 fewer than a week earlier, unexplained Your store counted 39 orders ₹2,58,805 The same, so no paid order is stuck');
  const [first, second] = stores(), { alert, took, gap } = first, usual = alert.comparison_revenue_paise;
  assert.deepEqual([took.paise, usual - took.paise, took.paise - alert.dip_revenue_paise], [36007872, gap.unexplained_paise, first.proposal.recoverable_paise]);
  assert.deepEqual(drawn(0), shares(usual, [['took', usual]], [['took', took.paise], ['missing', gap.unexplained_paise]], [['counted', alert.dip_revenue_paise], ['uncounted', gap.explained_paise]]));
  assert.deepEqual(drawn(1), shares(64, [['took', 64]], [['took', 39], ['missing', 25]], [['counted', 39]]));
  // Money that cannot be placed is a part of its own, and is not called unexplained.
  const untimed = dashboardHtml([{ ...first, gap: { ...gap, explained_paise: gap.explained_paise - 1000000, untimed_paise: 1000000 } }, second]);
  assert.match(books(0, 'open', untimed), /₹87,994 less than a week earlier, unexplained Your store counted ₹3,32,831 58 orders ₹27,247 paid, but not counted: 7 orders ₹10,000 of it perhaps not paid on this day$/);
  assert.deepEqual(drawn(0, 'open', untimed)[2].map(([name]) => name), ['counted', 'uncounted', 'untimed']);
  // Stuck orders can be worth more than the drop. Razorpay then took more than a week earlier, and the scale is its own.
  const extra = 10000000, dear = first.history.orders.find(o => o.group === 'stuck').id, more = took.paise + extra, orders = first.history.orders.map(o => o.id === dear ? { ...o, paise: o.paise + extra } : o);
  const above = dashboardHtml([{ ...first, history: { ...first.history, orders }, took: { ...took, paise: more }, gap: { explained_paise: alert.gap_paise, untimed_paise: 0, unexplained_paise: 0 } }, second]);
  assert.match(books(0, 'open', above), /Razorpay took ₹4,60,079 ₹12,006 more than a week earlier Your store counted ₹3,32,831 58 orders ₹1,27,247 paid, but not counted: 7 orders$/);
  assert.deepEqual(drawn(0, 'open', above), shares(more, [['took', usual]], [['took', more]], [['counted', alert.dip_revenue_paise], ['uncounted', more - alert.dip_revenue_paise]]));
  // Rows that would not subtract are refused, and so is a fix with no total from Razorpay to set it beside.
  for (const wrong of [{ took: { ...took, paise: took.paise + 1 } }, { took: { ...took, paise: null } }]) assert.throws(() => dashboardHtml([{ ...first, ...wrong }, second]), /its history/);
  assert.throws(() => dashboardHtml([first, { ...second, took: { payments: 64, paise: null } }]), /its history/);
});

test('a day with no week before it to compare with says so, and is not a drop', () => {
  const [first, second] = stores(), days = first.history.days.map((day, i) => i ? day : { ...day, week_before: { revenue_paise: 0, paid_orders: 0 }, below_pct: null });
  assert.equal(rows(store(0, dashboardHtml([{ ...first, history: { ...first.history, days } }, second])))[0][3], 'none');
});

const FIRST_LIMITS = 'Before you decide More orders could get stuck The connection to Razorpay is not repaired. It does not prove the drop is solved Most of it stays unexplained. The proof is a report The payment records were not opened.';
const card = (n, state, page) => words(part(store(n, page, state), 'section class="card"'));
test('approving asks once more with every order and its worth, and no limit of the fix is hidden before it or after', () => {
  assert.equal(card(0, 'open'), `Mark 7 orders as paid? Customers have already paid ₹27,247 for them. Nobody is charged again. See the 7 orders ${FIRST_LIMITS} Approve Reject`);
  const { proposal } = stores()[0], asking = card(0, 'asking');
  assert.ok(asking.startsWith('Approve these 7 orders, worth ₹27,247? Order '));
  assert.deepEqual([...asking.matchAll(/Order (\d+) (₹[\d,.]+)/g)].map(m => [Number(m[1]), paise(m[2])]), proposal.orders.map(o => [o.id, o.paise]));
  assert.ok(asking.endsWith(`Total ₹27,247.47 ${FIRST_LIMITS} Yes, mark 7 orders as paid Go back`));
  assert.equal(card(0, 'approve'), '7 orders are now marked as paid Your store now counts ₹27,247 that customers had already paid. It counts from the hour you approved, so the figures for 18 Nov stay as they were. The connection to Razorpay is still not repaired This fix left it out. This does not mean that your store’s revenue is back See 48 hours later Start again');
  assert.match(card(0, 'reject'), /^You rejected the fix, so nothing was changed This incident is closed\. 7 orders worth ₹27,247 are still marked as unpaid in your store .* Start again$/);
  assert.match(card(1, 'open'), /^Change nothing and keep watching .* ₹1,34,598 of the drop stays unexplained No record proves what caused it\. See 48 hours later$/);
  assert.doesNotMatch(card(1, 'open'), /Approve|Reject/);
});

test('the rows say what a decision changed, and a rejection changes none', () => {
  assert.match(books(0, 'approve'), / Your store counted ₹3,32,831 58 orders ₹27,247 counted since you approved$/);
  assert.deepEqual(drawn(0, 'approve')[2].map(([name]) => name), ['counted', 'corrected']);
  for (const state of ['asking', 'reject']) assert.deepEqual([books(0, state), drawn(0, state)], [books(0), drawn(0)]);
  // The label of the alert's own day says the same.
  assert.match(store(0, html, 'approve'), /₹27,247 counted since you approved/);
});

test('48 hours later leads with the paid orders that are stuck, and shows both comparisons and no cause', () => {
  assert.match(says(0, 'later'), /^59 paid orders are stuck Customers paid ₹6,46,277 for them, and your store does not count it\. See the 59 orders First store 48 hours later, 20 Nov, 15:00 IST /);
  assert.equal(books(0, 'later'), 'A week earlier ₹4,39,591 71 orders Counted, last 24 hours ₹3,36,257 ₹3,04,320 paid, but not counted: 27 orders');
  assert.match(books(1, 'later'), /^A week earlier ₹[\d,]+ \d+ orders Counted, last 24 hours ₹[\d,]+ No paid order got stuck in these 24 hours$/);
  // Paid orders came to more than a week earlier, so the scale is theirs and no row runs past it.
  const { week_before: week, revenue_paise: counted, stuck } = stores()[0].branches.approve.days[1], whole = counted + stuck.paise;
  assert.deepEqual(drawn(0, 'later'), shares(whole, [['took', week.revenue_paise]], [['counted', counted], ['uncounted', stuck.paise]]));
  assert.match(says(1, 'later'), /^No paid orders are stuck, and revenue is back Second store 48 hours later, 21 Nov, 00:00 IST /);
  assert.match(card(0, 'later'), /^Compared with usual, revenue is back 19 Nov 20 Nov Counted ₹2,23,447 ₹3,36,257 Paid, but not counted ₹3,41,957 32 orders ₹3,04,320 27 orders Against the average of 2 earlier weeks −2\.61% \+11\.94% Against one week earlier −15\.95% −23\.51% /);
  assert.match(card(0, 'later'), /19 Nov includes ₹27,247 from the 7 orders you approved\. The connection to Razorpay is still not repaired This fix left it out\. Nothing shows that the fix is why revenue is back Start again$/);
  assert.match(card(1, 'later'), /Nothing shows that the drop’s cause has gone Nothing in your store was changed\.$/);
  // Only what has a follow-up can open that view.
  assert.deepEqual([...html.matchAll(/data-opens="(.*?)"/g)].map(m => m[1]), ['approve later', 'open later']);
});

test('the activity is a dated list, newest first, that grows with what was done', () => {
  const activity = (n, state) => [...part(store(n, html, state), 'ol class="activity"').matchAll(/<li.*?<time datetime="(.*?)">(.*?)<\/time><div><b>(.*?)<\/b>/g)].map(m => m.slice(1));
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

test('every verdict is said in its own words, and one that revenue is not back is never put as good news', () => {
  const [first, second] = stores(), { monitor } = second.branches;
  for (const [revenue, answer, rule] of [[{ fixed: 'reopened' }, 'revenue is still down', /the second day is at least/], [{ fixed: 'uncertain', reason: 'between_thresholds' }, 'it is unclear if revenue is back', /Neither is true here/],
    [{ fixed: 'uncertain', reason: 'sale_week' }, 'it is unclear if revenue is back', /A sale was running/], [{ fixed: 'uncertain', reason: 'no_clean_baseline' }, 'it is unclear if revenue is back', /nobody can say what is usual/]]) {
    const page = dashboardHtml([first, { ...second, branches: { monitor: { ...monitor, revenue } } }]);
    assert.ok(says(1, 'later', page).startsWith(`No paid orders are stuck, but ${answer} `), answer);
    assert.match(card(1, 'later', page), rule);
    assert.match(card(1, 'later', page), / Nothing in your store was changed$/);
  }
});

test('with no change recommended, nothing in the store asks for a decision or hints that one is missing', () => {
  for (const state of ['open', 'later']) assert.doesNotMatch(says(1, state).replace('so there is nothing to approve', ''), /approv|reject|decision|decide|\bfix\b|proposed|not available/i, state);
  assert.doesNotMatch(store(1), /<button[^>]* disabled/);
});

test('the notice comes first, and the page is made only from recordings whose follow-up was simulated', () => {
  assert.match(html, /<body><div class="strip" role="region" aria-label="What is real">/);
  assert.match(words(part(html, 'details')), /^Simulated stores\. Recorded AI investigations\. No real money moves\. What is real\? .*No AI runs while you are here.*did not all end the same way\. People worded the checks and findings you read\..*sorted the findings into Confirmed, Likely and Unknown.*prepared beforehand in a simulator.*made up\.$/);
  const [first] = stores(), { branches } = first;
  for (const incidents of [[first], [first, read(EXAMPLE)], [first, { ...first, history: null }], [first, { ...first, branches: { ...branches, reject: null } }],
    [first, { ...first, branches: { ...branches, approve: { ...branches.approve, days: null } } }], [first, { ...first, branches: { ...branches, approve: { ...branches.approve, changed: 'some' } } }],
    [first, { ...first, history: { ...first.history, orders: first.history.orders.filter(o => o.group !== 'stuck') } }]]) assert.throws(() => dashboardHtml(incidents), /two recorded incidents, each with its history/);
});

test('both addresses serve the page to a read only, and it asks for nothing and reads no file or key', async () => {
  for (const [path, get, opens] of [['/runs/merchant', GET, 0], ['/runs/merchant/second', GET_SECOND, 1]]) {
    const gate = method => publicReplayGate(new Request(`https://crosssignal.example.workers.dev${path}`, { method }));
    for (const method of ['GET', 'HEAD']) assert.equal(gate(method), null);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(gate(method).status, 405);
    const response = get();
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(await response.text(), dashboardHtml(stores(), opens));
  }
  assert.doesNotMatch(html, /@import|<link|<img|src="|url\((?!data:font\/woff2)/);
  const reached = reachedFrom('app/runs/merchant/second/route.ts');
  assert.ok(reached.includes('merchant-demo/dashboard.mjs'), 'the walk follows imports');
  // The one that can read a file does so only when loadDaily is called, and the page never calls it.
  assert.deepEqual(reached.filter(file => /node:fs/.test(readFileSync(file, 'utf8'))), ['db/benchmark/ga4-daily.mjs']);
  assert.deepEqual(reached.filter(file => /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|process\.env/.test(readFileSync(file, 'utf8'))), []);
});

test('the page holds nothing private about a run, and an id only inside the evidence that explains it', () => {
  assert.doesNotMatch(html, /deepseek|nebius|sha256|[0-9a-f]{64}|merchant-demo-\d/i);
  assert.doesNotMatch(html.replace(/<template.*?<\/template>|data-open=".*?"/gs, ''), /\b(evt|pay|order|msg)_\w/);
});

test('the second address opens the same page on the second store', () => {
  const second = dashboardHtml(stores(), 1), shown = page => [...page.matchAll(/<article data-store="(\d)"[^>]*?( hidden)?>/g)].map(m => !m[2]);
  assert.deepEqual([shown(html), shown(second)], [[true, false], [false, true]]);
  assert.deepEqual([...second.matchAll(/data-pick="(\d)" aria-current="(.*?)"/g)].map(m => m[2]), ['false', 'true']);
  assert.equal(second.replace(/ hidden>|>/g, '>').replaceAll(/aria-current="\w+"/g, ''), html.replace(/ hidden>|>/g, '>').replaceAll(/aria-current="\w+"/g, ''));
});

const panel = (n, name, state = 'open', page = html) => { const all = store(n, page, state); return all.slice(all.indexOf(`data-panel="${name}"`)).split('<div class="panel"')[0].replace(/^[^>]*>/, ''); };
const items = (n, name) => [...panel(n, name).matchAll(/<li data-about>(.*?)<\/li>/gs)].map(m => m[1]);
const buttons = part => [...part.matchAll(/data-open="(.*?)" aria-label="(.*?)">(.*?)<\/button>/g)].map(m => m.slice(1));
test('every finding shows its standing and offers its own claim, and one with no evidence offers none', () => {
  stores().forEach(({ findings }, n) => {
    const shown = items(n, 'findings').map(item => ({ text: words(part(item, 'p')), standing: words(part(item, 'span')).toLowerCase(), claim: buttons(item).map(([claim]) => claim) }));
    const wanted = findings.map(f => ({ text: words(f.text), standing: f.standing + (f.claim === 'cause' ? ' cause' : ''), claim: f.claim ? [f.claim] : [] }));
    const byText = (a, b) => a.text < b.text ? -1 : 1;
    assert.deepEqual(shown.toSorted(byText), wanted.toSorted(byText));
    assert.equal(shown[0].standing, 'likely cause');
    // A heading says the standing of all that is under it, so each finding's own is not said twice.
    assert.equal(panel(n, 'findings').match(/<span class="standing" hidden>/g).length, findings.length);
    for (const state of ['approve', 'reject', 'later']) assert.equal(panel(n, 'findings', state), panel(n, 'findings'), 'no decision changes a finding');
  });
});

const groups = (n, page) => [...panel(n, 'findings', 'open', page).matchAll(/<section.*?<\/section>/gs)].map(([group]) => [words(part(group, 'h3')), words(part(group, 'p class="note"')), [...group.matchAll(/<li /g)].length]);
test('the likely cause leads the findings, and each group says what its standing means', () => {
  const LIKELY = 'No record confirms it.', CONFIRMED = 'A record or report shows it.', UNKNOWN = 'No evidence settles it.';
  assert.deepEqual(groups(0), [['Likely cause', LIKELY, 1], ['Confirmed', CONFIRMED, 3], ['Unknown', UNKNOWN, 2]]);
  assert.deepEqual(groups(1), [['Likely cause', LIKELY, 1], ['Also likely', LIKELY, 1], ['Confirmed', CONFIRMED, 4], ['Unknown', UNKNOWN, 2]]);
  // Nothing leads where no cause was found, and "also" is said of nothing.
  const [first, second] = stores();
  assert.deepEqual(groups(1, dashboardHtml([first, { ...second, findings: second.findings.filter(f => f.claim !== 'cause') }])).map(([name]) => name), ['Likely', 'Confirmed', 'Unknown']);
});

test('every check says what was looked at, why and what it showed, and names each piece of its evidence', () => {
  stores().forEach(({ steps }, n) => {
    const shown = items(n, 'checks');
    assert.deepEqual(shown.map(item => words(item.split('<p class="behind">')[0])), steps.map(s => `${s.checked} Why: ${s.why} ${s.learned}`));
    assert.deepEqual(shown.map(item => buttons(item).map(([claim]) => claim)), steps.map(s => s.claims));
    shown.forEach((item, i) => { for (const [, label, name] of buttons(item)) assert.equal(label, `${name}: ${steps[i].checked}`); });
  });
  const named = n => items(n, 'checks').map(item => buttons(item).map(([, , name]) => name));
  assert.deepEqual(named(0), [['7 orders', '₹27,247.47'], ['₹3,60,078.72', '₹4,48,072.53 a week earlier', '₹3,32,831.25'], ['13 undelivered messages', '0 undelivered messages a week earlier'],
    ['Visits on 17 November', 'Visits on 18 November'], [10836, 10839, 10841, 10843, 10846, 10847, 10849].map(id => `Order ${id}`)]);
  assert.deepEqual(named(1).slice(2), [['39 delivered messages'], ['Change of 12 November'], ['Message of 15 November, 22:17', 'Message of 17 November, 17:35', 'Message of 17 November, 18:26', 'Message of 18 November, 16:49']]);
});

test('every evidence button has its own prepared view, the panel says the store is simulated, and its code is the explorer’s own', () => {
  for (const n of [0, 1]) for (const [claim] of buttons(store(n))) assert.equal(html.split(`<template data-investigation="store-${n}" data-claim="${claim}">`).length, 2, claim);
  assert.match(html, /<\/div>\n<dialog class="evidence-panel".*?<p class="evidence-note">Simulated store<\/p>/s);
  assert.equal(drifted(), false);
});

test('the orders are listed newest first, in groups that follow the decision and the time', () => {
  const table = (n, state) => [...panel(n, 'orders', state).matchAll(/<tr data-group="(.*?)"[^>]*>(.*?)<\/tr>/g)].map(([, group, row]) => [group, ...[...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(m => words(m[1]))]);
  const sizes = (n, state) => ['counted', 'stuck', 'unpaid'].map(group => table(n, state).filter(([g]) => g === group).length);
  assert.deepEqual(['open', 'asking', 'reject', 'approve', 'later'].map(state => sizes(0, state)), [[58, 7, 6], [58, 7, 6], [58, 7, 6], [65, 0, 6], [65, 59, 6]]);
  assert.deepEqual(['open', 'later'].map(state => sizes(1, state)), [[39, 0, 2], [39, 0, 2]]);
  // The number on each button and on the tab is the number of rows it lists.
  for (const [n, states] of [[0, ['open', 'approve', 'reject', 'later']], [1, ['open', 'later']]]) for (const state of states) {
    const own = sizes(n, state), all = own.reduce((a, b) => a + b);
    assert.equal(words(part(panel(n, 'orders', state), 'div class="filters"')), `All ${all} Counted ${own[0]} Stuck ${own[1]} Unpaid ${own[2]}`);
    assert.ok(words(store(n, html, state)).includes(` Checks 5 Orders ${all} Activity `));
  }
  const [{ proposal, alert, branches: { approve } }] = stores(), stuck = state => table(0, state).filter(([group]) => group === 'stuck'), of = list => list.map(row => [Number(row[1]), paise(row[3])]).sort();
  assert.deepEqual(of(stuck('open')), proposal.orders.map(o => [o.id, o.paise]).sort());
  assert.deepEqual(of(stuck('later')), approve.newly_stuck.list.map(o => [o.id, o.paise]).sort());
  assert.equal(table(0, 'open').filter(([group]) => group === 'counted').reduce((sum, row) => sum + paise(row[3]), 0), alert.dip_revenue_paise);
  const said = (state, id) => table(0, state).find(row => row[1] === String(id));
  assert.deepEqual(['open', 'approve'].map(state => said(state, 10849)), [['stuck', '10849', '18 Nov, 14:36', '₹6,014.88', 'Paid, but not counted'], ['counted', '10849', '18 Nov, 14:36', '₹6,014.88', 'Counted since you approved']]);
  for (const state of ['open', 'later']) { const ids = table(0, state).map(row => Number(row[1])); assert.deepEqual(ids, ids.toSorted((a, b) => b - a)); }
  assert.match(words(panel(0, 'orders', 'later')), /The 71 orders placed in the 24 hours before the alert\. Also the 59 that got stuck after it\. Later orders that did not get stuck are not listed\./);
});

test('a fix with two parts asks for both, and a repair that failed is said wherever its result shows', () => {
  const [first, second] = stores(), proposal = { ...first.proposal, actions: ['repair_connection', 'mark_orders_paid'], leaves_connection: false };
  const page = dashboardHtml([{ ...first, proposal, gap: { ...first.gap, explained_paise: 1000000, unexplained_paise: first.alert.gap_paise - 1000000 } }, second]);
  assert.match(card(0, 'open', page), /^Repair the connection to Razorpay and mark 7 orders as paid\? .* Only ₹10,000 of the ₹27,247 is known to explain the drop/);
  const none = dashboardHtml([{ ...first, gap: { explained_paise: 0, untimed_paise: 0, unexplained_paise: first.alert.gap_paise } }, second]);
  assert.match(card(0, 'open', none), /All of it stays unexplained\. None of the ₹27,247 is known to explain the drop/);
  for (const state of ['approve', 'later']) assert.match(card(0, state, page), /The connection to Razorpay was not repaired That part of the fix failed\./);
});

test('no words on the page are joined by a dot or a bar', () => {
  assert.doesNotMatch(words(html.replace(/<(script|style)[ >].*?<\/\1>/gs, '')), /[|·•]/);
});
