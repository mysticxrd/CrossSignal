import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GET } from '../app/runs/merchant/route.ts';
import { GET as GET_SECOND } from '../app/runs/merchant/second/route.ts';
import { readIncident } from '../merchant-demo/incident.mjs';
import { demoHtml, receipts } from '../merchant-demo/page.mjs';
import { EXAMPLE } from '../scripts/merchant-demo-example.mjs';
import { drifted } from '../scripts/merchant-demo-explorer.mjs';
import { NO_CHANGE } from '../scripts/merchant-demo-no-change.mjs';
import { INCIDENTS } from '../scripts/merchant-demo-recorded.mjs';
import { reachedFrom } from './helpers/import-walk.mjs';
import { publicReplayGate } from '../worker/public-replay.mjs';

const page = (edit = () => {}) => { const raw = JSON.parse(readFileSync(EXAMPLE, 'utf8')); edit(raw); return demoHtml(readIncident(raw)); };
const screen = (html, name) => html.match(new RegExp(`<section data-screen="${name}".*?</section>`, 's'))[0];
const goes = html => [...html.matchAll(/data-go="([\w-]+)"/g)].map(m => m[1]);
const words = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
// What a screen shows before the reader opens anything: a folded part is its summary, and a hidden one is nothing. Folds
// inside a fold go first.
const folded = html => { const less = html.replace(/<details>(<summary>.*?<\/summary>)(?:(?!<details>).)*?<\/details>/gs, '$1'); return less === html ? html : folded(less); };
const atFirst = html => words(folded(html.replace(/<div data-when="\w+" hidden>.*?<\/div>/gs, ''))).trim();

test('the alert leads with the size of the drop, and folds the exact figures in rupees and store time', () => {
  assert.equal(atFirst(screen(page(), 'alert')), 'Your store’s revenue is down 32% You run this store. It took ₹32,000 less than in the same 24 hours a week earlier. A week earlier ₹1,00,000 Last 24 hours ₹68,000 Find out why See the exact figures');
  // Both weeks are drawn on one scale, and what is missing is left empty.
  assert.deepEqual([...screen(page(), 'alert').matchAll(/<i class="(\w+)" style="(.*?)">/g)].map(m => m.slice(1)), [['counted', 'height:100.00%'], ['missing', 'flex:1'], ['counted', 'height:68.00%']]);
  const alert = words(screen(page(), 'alert'));
  for (const text of ['revenue is down 32%', '₹68,000', '₹1,00,000', '₹32,000 less', 'raised at 25%', '2026-12-03 14:00 IST to 2026-12-04 14:00 IST',
    '2026-11-26 14:00 IST to 2026-11-27 14:00 IST']) assert.ok(alert.includes(text), text);
});

test('another alert’s figures replace every one of them', () => {
  // Changed after reading: the reader refuses an alert that disagrees with its evidence, and only the display is under test.
  const incident = readIncident(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  const alert = words(screen(demoHtml({ ...incident, alert: { ...incident.alert, dip_revenue_paise: 6800000, comparison_revenue_paise: 12500050,
    gap_paise: 5700050, gap_pct: 45.6, threshold_pct: 30 } }), 'alert'));
  for (const text of ['revenue is down 46%', 'It took ₹57,001 less', '45.6% down', '₹1,25,000.50', '₹57,000.50 less', 'raised at 30%']) assert.ok(alert.includes(text), text);
  assert.doesNotMatch(alert, /32%|₹1,00,000/);
});

// The disclosure above every screen: its one line, and what that opens to.
const strip = html => html.match(/<main>\s*(<section class="strip".*?<\/section>)\s*<noscript>.*?<\/noscript>\s*<section data-screen="alert"/s)[1];

test('the disclosure comes first on the page, says in one line what is real, and follows the kind of data', () => {
  assert.equal(atFirst(strip(page())), 'Simulated store. Example written by hand. No real money moves. What is real?');
  assert.match(words(strip(page())), /AI Example investigation written by hand\. No AI ran\. .* What follows each decision was written by hand\./);
  const recorded = strip(page(raw => { raw.source.investigation = { kind: 'recorded', model: '<b>example', recorded_on: '2026-12-20', log_sha256: 'a'.repeat(64) }; }));
  assert.equal(atFirst(recorded), 'Simulated store. Recorded AI investigation. No real money moves. What is real?');
  assert.match(words(recorded), /AI investigation by &lt;b&gt;example, recorded 2026-12-20/);
  assert.doesNotMatch(words(recorded), /No AI ran|by hand\. No real/);
});

test('it opens on the alert, whose one button leads to the answer and gives nothing away', () => {
  const html = page(), alert = screen(html, 'alert');
  assert.deepEqual([...html.matchAll(/data-screen="([\w-]+)"( hidden)?/g)].map(m => [m[1], !!m[2]]), [['alert', false],
    ...['answer', 'decision', 'approve', 'later', 'reject'].map(name => [name, true])]);
  assert.deepEqual(goes(alert), ['answer']);
  assert.doesNotMatch(alert + html.match(/<title>.*<\/title>/)[0], /six|unpaid|razorpay|webhook/i);
});

// The folds of a screen that are not inside another, as [name, what opening it shows].
const folds = html => { const inner = html.replace(/<ul class="checks".*?<\/ul>/gs, list => list.replace(/<(\/?)(details|summary)>/g, '<$1x-$2>'));
  return [...inner.matchAll(/<details><summary>(.*?)<\/summary>(.*?)<\/details>/gs)].map(m => [m[1], m[2].replace(/<(\/?)x-/g, '<$1')]); };
const fold = (html, name) => folds(screen(html, 'answer')).find(f => f[0] === name)?.[1];
// The checks, each as [name, what opening it shows].
const checks = (html, count) => folds(fold(html, `See the ${count} checks`).replace(' class="checks"', ''));

test('every check is one line in a list on the answer, and opens to why it was made and what it showed', () => {
  for (const path of [EXAMPLE, INCIDENTS.first.file, NO_CHANGE, INCIDENTS.second.file]) {
    const raw = JSON.parse(readFileSync(path, 'utf8')), html = demoHtml(readIncident(raw)), list = checks(html, raw.steps.length);
    assert.deepEqual(list.map(f => f[0]), raw.steps.map(s => s.checked));
    list.forEach(([, body], i) => { for (const part of [raw.steps[i].why, raw.steps[i].learned]) assert.ok(words(body).includes(part), part); });
    // No check is told twice.
    for (const { why, learned } of raw.steps) for (const part of [why, learned]) assert.equal(html.replace(/<(script|template).*?<\/\1>/gs, '').split(part).length, 2, part);
  }
  assert.ok(fold(page(raw => { raw.steps.length = 1; }), 'See the one check'));
});

const LABEL = { confirmed: 'Confirmed by a record or report', likely: 'Likely, but no record confirms it', unknown: 'Unknown: no evidence settles this' };
const plain = html => words(html).replace(/ ([,:])/g, '$1').trim();

test('every finding is folded by how certain it is, says so in its own label, and moves with the claim behind it', () => {
  for (const which of ['first', 'second']) {
    const { findings } = recorded(which), found = folds(screen(demoHtml(recorded(which)), 'answer')).filter(f => f[1].includes('class="found"'));
    assert.deepEqual(found.map(f => f[0]), ['Confirmed findings', 'Likely cause', ...which === 'second' ? ['Other likely problems'] : [], 'Still unknown']);
    const items = found.flatMap(f => f[1].match(/<li>.*?<\/li>/g)).map(plain);
    assert.equal(items.length, findings.length);
    findings.forEach((f, i) => assert.ok(items[i].startsWith(`${f.text} ${LABEL[f.standing]}`), items[i]));
  }
  // With no claim behind any of them, nothing is confirmed or likely, and an empty fold is not shown.
  assert.deepEqual(folds(screen(page(raw => { for (const f of raw.findings) f.claim = null; }), 'answer')).map(f => f[0]), ['Still unknown', 'See the 4 checks', 'See the exact figures']);
});

test('the answer says how much of the drop is explained, as a bar to scale and in words', () => {
  const incident = readIncident(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  const answer = (explained_paise, untimed_paise, unexplained_paise, gap_paise = 3200000) => {
    const html = screen(demoHtml({ ...incident, alert: { ...incident.alert, gap_paise }, gap: { explained_paise, untimed_paise, unexplained_paise } }), 'answer');
    return { says: html.match(/<h1.*?>(.*?)<\/h1>/)[1], bar: [...html.matchAll(/<i class="(\w+)" style="flex:(\d+)">/g)].map(m => [m[1], Number(m[2])]), label: html.match(/role="img" aria-label="(.*?)"/)[1],
      parts: [...html.match(/<dl class="parts">.*?<\/dl>/s)[0].matchAll(/<div style="flex:\d+ 1 0">(.*?)<\/div>/g)].map(m => plain(m[1])) };
  };
  const explained = `Paid during the drop, but your store missed it. ${LABEL.confirmed}`;
  assert.deepEqual(answer(1200000, 0, 2000000), { says: 'About 38% of the drop is explained', bar: [['explained', 1200000], ['unexplained', 2000000]], label: 'Explained: about 38%. Unexplained: about 63%.',
    parts: [`Explained ₹12,000 ${explained}`, `Unexplained ₹20,000 ${LABEL.unknown}`] });
  // A part that cannot be placed is neither explained nor left out.
  assert.deepEqual(answer(900000, 300000, 2000000), { says: 'About 28% of the drop is explained for certain', bar: [['explained', 900000], ['untimed', 300000], ['unexplained', 2000000]],
    label: 'Explained: about 28%. Cannot be placed: about 9%. Unexplained: about 63%.',
    parts: [`Explained ₹9,000 ${explained}`, `Cannot be placed ₹3,000 Also paid, but nothing shows whether it was during the drop. ${LABEL.unknown}`, `Unexplained ₹20,000 ${LABEL.unknown}`] });
  assert.equal(answer(0, 300000, 2900000).says, 'None of the drop is explained for certain');
  assert.deepEqual(answer(0, 0, 3200000), { says: 'None of the drop is explained', bar: [['unexplained', 3200000]], label: 'Unexplained: all.', parts: [`Unexplained ₹32,000 ${LABEL.unknown}`] });
  assert.deepEqual([answer(3200000, 0, 0).says, answer(3200000, 0, 0).label], ['All of the drop is explained', 'Explained: all.']);
  // Rounding never makes a part vanish, nor turns most of the drop into all of it.
  assert.deepEqual([answer(1000, 0, 3199000).says, answer(3199000, 0, 1000).says], ['About 1% of the drop is explained', 'About 99% of the drop is explained']);
});

test('the exact amounts are one tap from the rounded ones', () => {
  assert.equal(plain(fold(demoHtml(recorded('first')), 'See the exact figures')), 'Your store took ₹1,15,241.28 less than a week earlier. Explained ₹27,247.47 Unexplained ₹87,993.81');
  assert.equal(plain(fold(demoHtml(recorded('second')), 'See the exact figures')), 'Your store took ₹1,34,598.35 less than a week earlier. Unexplained ₹1,34,598.35');
});

const opens = html => [...html.matchAll(/<button type="button" data-open="(.*?)".*?>(.*?)<\/button>/g)].map(m => m.slice(1));

test('every finding with evidence opens its own claim, and one without offers none', () => {
  for (const path of [EXAMPLE, INCIDENTS.first.file, NO_CHANGE]) {
    const raw = JSON.parse(readFileSync(path, 'utf8')), html = demoHtml(readIncident(raw)), items = screen(html, 'answer').match(/<ul class="found".*?<\/ul>/gs).join('').match(/<li>.*?<\/li>/g);
    for (const { text, claim } of raw.findings) assert.deepEqual(opens(items.find(i => i.startsWith(`<li>${text}<br>`))), claim ? [[claim, 'See the evidence']] : [], text);
    // Everything a button names has a view prepared in the page, so none falls back to "not part of this investigation".
    const prepared = new Set([...html.matchAll(/<template data-investigation="incident" data-claim="(.*?)"/g)].map(m => m[1]));
    assert.deepEqual(opens(html).filter(([id]) => !prepared.has(id)), []);
  }
});

test('each check opens the claims it rests on, named by what they are', () => {
  const names = (html, count = 4) => checks(html, count).map(f => opens(f[1])), first = names(demoHtml(recorded('first')), 5);
  assert.deepEqual(first.slice(0, 4), [[['c4', '7 orders'], ['c3', '₹27,247.47']], [['c7', '₹3,60,078.72'], ['c8', '₹4,48,072.53 a week earlier'], ['c1', '₹3,32,831.25']],
    [['c5', '13 undelivered messages'], ['c6', '0 undelivered messages a week earlier']], [['record:ga4:2026-11-17', 'Visits on 17 November'], ['record:ga4:2026-11-18', 'Visits on 18 November']]]);
  assert.deepEqual(first[4][0], ['record:order:10836', 'Order 10836']);
  assert.deepEqual(names(page(raw => { raw.steps[0].claims = ['c5', 'record:pay_Example0000001']; }))[0], [['c5', '₹80,000, fell 20%'], ['record:pay_Example0000001', 'pay_Example0000001']]);
  // A claim with nothing to name it by still has a button.
  assert.deepEqual(names(page(raw => { raw.steps[0].claims = ['c2', 'cause']; }))[0], [['c2', '6 orders'], ['cause', 'See the evidence']]);
});

test('the open panel still says that the store is simulated', () => {
  assert.match(page().match(/<dialog class="evidence-panel".*?<\/dialog>/s)[0], /<p class="evidence-note">Simulated store<\/p>/);
});

test('the evidence panel’s code in the page is the evidence explorer’s own', () => {
  assert.equal(drifted(), false, 'run node scripts/merchant-demo-explorer.mjs');
});

const decision = edit => screen(page(edit), 'decision');
const buttons = html => [...html.matchAll(/<button type="button" data-decide="(\w+)"( disabled)?.*?>(.*?)<\/button>/g)].map(m => [m[1], !!m[2], m[3]]);

test('the decision card works out every figure from the incident and lists the orders', () => {
  const { proposal } = JSON.parse(readFileSync(EXAMPLE, 'utf8')), card = decision(), text = words(card);
  for (const part of ['Mark 6 orders as paid?', 'already paid ₹12,000 for them', 'Nobody is charged again.', 'does not prove the drop is solved ₹20,000 stays unexplained', 'Together, ₹12,000.']) assert.ok(text.includes(part), part);
  assert.deepEqual([...card.matchAll(/<li>Order (\d+): ₹([\d,.]+)<\/li>/g)].map(m => [Number(m[1]), Number(m[2].replace(/,/g, '')) * 100]), proposal.orders.map(o => [o.id, o.paise]));
  assert.deepEqual(goes(card), ['approve', 'alert', 'reject', 'alert', 'answer']);
  assert.deepEqual(goes(screen(page(), 'answer')), ['decision', 'alert']);
  // Changed after reading, as only the display is under test: one order, and a drop it covers.
  const incident = readIncident(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  const one = atFirst(screen(demoHtml({ ...incident, gap: { explained_paise: 3200000, untimed_paise: 0, unexplained_paise: 0 },
    proposal: { ...incident.proposal, orders: incident.proposal.orders.slice(0, 1), recoverable_paise: 3200000 } }), 'decision'));
  assert.match(one, /Mark 1 order as paid\? .*already paid ₹32,000 for it\. .*See the 1 order /);
  assert.doesNotMatch(one, /unexplained|drop is solved|known to explain/);
  // Orders paid before the drop are worth fixing, and the card does not count them as part of it.
  const older = gap => atFirst(screen(demoHtml({ ...incident, gap }), 'decision'));
  assert.match(older({ explained_paise: 900000, untimed_paise: 200000, unexplained_paise: 2100000 }), /₹21,000 stays unexplained\. ₹2,000 cannot be placed: .*Only ₹9,000 of the ₹12,000 is known to explain the drop/);
  assert.match(older({ explained_paise: 0, untimed_paise: 0, unexplained_paise: 3200000 }), /None of the ₹12,000 is known to explain the drop/);
});

test('the card shows both parts of a fix when there are two, and what one part leaves undone', () => {
  const both = atFirst(decision(raw => { raw.proposal.actions = ['repair_connection', 'mark_orders_paid']; })), one = atFirst(decision());
  assert.match(both, /^Repair the connection to Razorpay and mark 6 orders as paid\?/);
  assert.doesNotMatch(both, /not repaired|get stuck|turn(ed)? back on/);
  assert.match(one, /More orders could get stuck The connection to Razorpay is not repaired\./);
  assert.doesNotMatch(one, /Repair the connection/);
});

// Fewer words must not be won by dropping or folding a warning, so both are checked on the same screens.
test('the public incidents ask for little reading, and still show everything that could change the decision', () => {
  const first = demoHtml(recorded('first'), { next: '/runs/merchant/second' }), next = both();
  for (const html of [first, next]) for (const [, name] of html.matchAll(/data-screen="(\w+)"/g)) {
    const count = atFirst(screen(html, name).replace(html === first ? /<div data-next>.*?<\/div>/s : '', '')).split(' ').length;
    assert.ok(count <= 60, `${name}: ${count} words`);
  }
  const card = atFirst(screen(first, 'decision'));
  for (const limit of ['Nobody is charged again.', 'More orders could get stuck The connection to Razorpay is not repaired.', 'It does not prove the drop is solved ₹87,994 stays unexplained.',
    'The proof is a report The payment records were not opened.']) assert.ok(card.includes(limit), limit);
  assert.ok(atFirst(screen(next, 'decision')).includes('₹1,34,598 of the drop stays unexplained'));
  for (const [html, part] of [[first, 'Unexplained ₹87,994 Unknown'], [next, 'Unexplained ₹1,34,598 Unknown']]) assert.ok(atFirst(screen(html, 'answer')).includes(part), part);
});

// Scripts are left out: `|` is an operator there.
test('no words anywhere in the demo are joined by a dot or a bar', async () => {
  for (const html of [await GET().text(), await GET_SECOND().text(), page(), second()]) assert.doesNotMatch(html.replace(/<script.*?<\/script>/gs, ''), /[|·•]/);
});

test('the rounded parts of a public incident’s drop add up to its rounded size', () => {
  for (const which of ['first', 'second']) {
    const { alert, gap } = recorded(which), rupees = paise => Math.round(paise / 100);
    assert.equal(rupees(gap.explained_paise) + rupees(gap.untimed_paise) + rupees(gap.unexplained_paise), rupees(alert.gap_paise), which);
  }
});

test('approving is the main button, and a choice is unavailable when nothing was prepared for it', () => {
  assert.deepEqual(decision().match(/<button[^>]* class="go"[^>]*>.*?<\/button>/g).map(words).map(t => t.trim()), ['Approve', 'See what happened', 'See what happened']);
  const labels = ['Approve', 'Reject'];
  const states = edit => { const card = decision(edit), all = buttons(card); assert.deepEqual(all.map(b => b[2]), labels); return [...all.map(b => b[1]), card.match(/Not available yet: (.*?)\./)?.[1]]; };
  assert.deepEqual(states(), [false, false, undefined]);
  assert.deepEqual(states(raw => { raw.branches.reject = null; }), [false, true, 'Reject']);
  assert.deepEqual(states(raw => { raw.branches = { approve: null, reject: null }; }), [true, true, 'Approve and Reject']);
});

const result = (name, edit) => words(screen(page(edit), name));
// The same screen before the reader opens anything.
const end = (name, edit) => atFirst(screen(page(edit), name));

test('approving shows the orders that changed and what they were worth, not that revenue recovered', () => {
  assert.equal(end('approve'), '6 orders are now marked as paid Your store now counts ₹12,000 that customers had already paid. '
    + 'The connection to Razorpay is still not repaired This fix left it out. This does not mean that your store’s revenue is back Move the clock 48 hours forward See the 6 orders Back Start again');
  assert.match(result('approve'), /See the 6 orders Order 1041: ₹1,500 .*Order 1046: ₹3,000 Together, ₹12,000\./);
});

test('a fix that was only partly applied says so before anything is opened, and counts only the orders that changed', () => {
  const applied = (...ids) => raw => { raw.branches.approve.applied = ids; };
  assert.match(end('approve', applied(1041, 1042)), /^Only 2 of 6 orders were marked as paid Your store now counts ₹4,000 .*4 orders worth ₹8,000 are still marked as unpaid in your store Customers have already paid for them\./);
  assert.match(result('approve', applied(1041, 1042)), /See the 2 orders marked as paid Order 1041: ₹1,500 Order 1042: ₹2,500 Together, ₹4,000\. See the 4 orders still marked as unpaid Order 1043: .*Order 1046: ₹3,000 Together, ₹8,000\./);
  assert.match(end('approve', applied(1042, 1043, 1044, 1045, 1046)), /1 order worth ₹1,500 is still marked as unpaid in your store Customers have already paid for it\./);
  assert.match(end('approve', applied()), /^The fix did not change any order 6 orders worth ₹12,000 are still marked as unpaid/);
  assert.doesNotMatch(result('approve', applied()), /now counts|revenue is back/);
});

test('the connection is said to be repaired only when the branch says so, and a repair that failed is not folded', () => {
  const fix = connection_repaired => raw => { raw.proposal.actions = ['repair_connection', 'mark_orders_paid']; Object.assign(raw.branches.approve, { connection_repaired }); };
  for (const name of ['approve', 'later']) {
    assert.match(result(name, fix(true)), /The connection to Razorpay was repaired\./, name);
    assert.doesNotMatch(result(name, fix(true)), /not repaired/, name);
    assert.match(end(name, fix(false)), /The connection to Razorpay was not repaired That part of the fix failed\./, name);
    // The fix that leaves the connection out worked as approved, and the page still says what it left.
    assert.match(end(name), /The connection to Razorpay is still not repaired This fix left it out\./, name);
  }
});

test('rejecting shows no change, no recovered money and a closed incident', () => {
  assert.equal(end('reject'), 'You rejected the fix, so nothing was changed This incident is closed. 6 orders worth ₹12,000 are still marked as unpaid in your store '
    + 'Customers have already paid for them. See the 6 orders Back Start again');
  assert.doesNotMatch(result('reject'), /now counts|marked as paid|approved/);
});

test('only a decision with a prepared branch has a result screen, and each leads back or starts again', () => {
  const results = edit => [...page(edit).matchAll(/data-screen="(\w+)" hidden data-result="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(results(), ['approve', 'later', 'reject']);
  assert.deepEqual(results(raw => { raw.branches.approve = null; }), ['reject']);
  assert.deepEqual(results(raw => { raw.branches = { approve: null, reject: null }; }), []);
  assert.deepEqual(results(raw => { raw.proposal = null; raw.branches = { monitor: null }; }), []);
  assert.match(second(), /data-screen="later" hidden data-result=""/);
  assert.deepEqual(goes(screen(second(), 'later')), ['decision', 'alert']);
  assert.deepEqual(['approve', 'later', 'reject'].map(name => goes(screen(page(), name))), [['later', 'decision', 'alert'], ['approve', 'alert'], ['decision', 'alert']]);
});

// What the follow-up found: what each day earned, how many more orders got stuck, and any other change to the branch.
const stuckOrders = (n, paise = 200000) => Array.from({ length: n }, (_, i) => ({ id: 2000 + i, placed_at: 1796373000, paise }));
const later = (paise, stuck, edit = () => {}) => raw => { const { approve } = raw.branches; approve.newly_stuck = stuckOrders(stuck);
  approve.windows.forEach(w => { w.revenue_paise = paise; }); edit(approve); };

test('each order is drawn as long as it is worth, and ticked only if the store now counts it', () => {
  const { proposal: { orders } } = JSON.parse(readFileSync(EXAMPLE, 'utf8')), most = Math.max(...orders.map(o => o.paise));
  const slips = html => [...html.matchAll(/<g( class="now")?.*?><path d="M\d+ 0h56V([\d.]+).*?<\/g>/g)].map(m => [Number(m[2]), m[0].includes('class="tick')]);
  const drawn = (name, edit) => slips(screen(page(edit), name)), want = (...ids) => orders.map(o => [Number((460 * o.paise / most).toFixed(1)), ids.includes(o.id)]);
  assert.deepEqual(drawn('decision'), want());
  assert.deepEqual(drawn('reject'), want());
  assert.deepEqual(drawn('approve'), want(...orders.map(o => o.id)));
  assert.deepEqual(drawn('approve', raw => { raw.branches.approve.applied = [1041, 1044]; }), want(1041, 1044));
  assert.deepEqual(drawn('approve', raw => { raw.branches.approve.applied = []; }), want());
  // However little an order is worth, it is ticked, and its torn edge stays inside its length.
  const small = receipts([{ id: 1, paise: 1000000 }, { id: 2, paise: 200000 }, { id: 3, paise: 10000 }], [1, 2, 3]);
  assert.deepEqual(slips(small), [[460, true], [92, true], [4.6, true]]);
  assert.match(small, /V4\.6l-7 -4\.6l-7 4\.6/);
});

test('48 hours later, both days, what is usual and what the store does not count are drawn on one scale', () => {
  const drawn = edit => [...screen(page(edit), 'later').matchAll(/<i class="(\w+)(?: within)?" style="height:([\d.]+)%"/g)].map(m => [m[1], Number(m[2])]);
  // The first day's own part, what the changed orders brought, is a share of that day.
  assert.deepEqual(drawn(), [['counted', 94], ['before', 12.77], ['usual', 100], ['counted', 82], ['usual', 100], ['stuck', 8]]);
  assert.deepEqual(drawn(later(12500000, 0)), [['counted', 100], ['before', 9.6], ['usual', 80], ['counted', 100], ['usual', 80]]);
  assert.deepEqual(drawn(later(5000000, 100)), [['counted', 25], ['before', 24], ['usual', 50], ['counted', 25], ['usual', 50], ['stuck', 100]]);
  // When the verdict is that the days cannot be compared, nothing is drawn as usual or said to be.
  for (const edit of [b => { b.windows.forEach(w => { w.weeks = []; }); }, b => { b.windows[1].weeks.length = 1; }, b => { b.windows[0].sale_week = true; }]) {
    const html = screen(page(later(9800000, 0, edit)), 'later'), days = html.slice(html.indexOf('<div class="days">'), html.indexOf('</figure>'));
    assert.doesNotMatch(days, /class="usual|>Usual<|% (?:below|above) usual/);
  }
  // The word stands where there is room: over the line, under it or over it inside the bar, or over a bar too short for it.
  for (const [paise, stuck, where] of [[9800000, 0, 'over" style="bottom:100.00%'], [10000000, 0, 'in below" style="bottom:100.00%'], [12500000, 0, 'in below" style="bottom:80.00%'],
    [100000000, 0, 'in" style="bottom:10.00%'], [12500000, 5000, 'over" style="bottom:1.25%']]) assert.ok(screen(page(later(paise, stuck)), 'later').includes(`<span class="${where}">Usual</span>`), `${paise} ${stuck}`);
});

test('48 hours later, one headline says whether revenue is back and whether more orders got stuck, for every verdict', () => {
  const sale = b => { b.windows[0].sale_week = true; }, few = b => { b.windows[1].weeks.length = 1; };
  for (const [edit, revenue, some, none] of [[later(9800000, 4), 'revenue is back', 'but', 'and'], [later(7000000, 4), 'revenue is still down', 'and', 'but'],
    ...[later(8200000, 4), later(9800000, 4, sale), later(9800000, 4, few)].map(edit => [edit, 'it is unclear if revenue is back', 'and', 'but'])]) {
    const says = (stuck, joined) => assert.ok(end('later', raw => { edit(raw); raw.branches.approve.newly_stuck = stuckOrders(stuck); })
      .startsWith(`After 48 hours, ${revenue}, ${joined} ${stuck || 'no'} more order${stuck === 1 ? '' : 's'} got stuck `), `${revenue}, ${stuck}`);
    says(4, some); says(1, some); says(0, none);
  }
  assert.match(end('later', later(9800000, 4)), /got stuck Usual ₹98,000 First day, including the 6 orders ₹98,000 Second day ₹8,000 Both days: paid, uncounted .*Nothing shows that the fix is why revenue is back/);
  assert.doesNotMatch(end('later', later(7000000, 0)), /uncounted|is why/);
});

test('the reason for the verdict, each day and the exact figures are one tap from the headline', () => {
  const why = (...of) => folds(screen(page(later(...of)), 'later')).find(f => f[0] === 'See how this was worked out')[1];
  assert.match(words(folds(screen(page(), 'later')).at(-1)[1]), /Neither is true here\. First day ₹94,000 6% below the usual ₹1,00,000, which is the average of 3 earlier weeks\. 2026-12-04 14:00 IST to 2026-12-05 14:00 IST \. Second day ₹82,000 18% below the usual .*first day includes ₹12,000 from the 6 orders marked as paid\. Customers had paid that before the fix\. Not in either day: ₹8,000 for the 4 orders that got stuck\./);
  for (const [of, said] of [[[9800000, 0], /back when neither day is more than 10% below usual\. .*No paid order was left pending/], [[7000000, 0], /still down when the second day is at least 25% below usual\./],
    [[9800000, 0, b => { b.windows[0].sale_week = true; }], /A sale was running/], [[9800000, 0, b => { b.windows[1].weeks.length = 1; }], /fewer than 2 ordinary earlier weeks/],
    [[8200000, 0, b => { b.windows[1].weeks = []; }], /Second day ₹82,000 There is no ordinary earlier week to compare with/], [[10500000, 0], /5% above the usual/]]) assert.match(words(why(...of)), said);
  // What went wrong is never only in there.
  assert.doesNotMatch(words(why(9800000, 4)), /unpaid|not repaired|did not/);
});

test('the account of what is AI, code and simulation says only what the incident’s source supports', () => {
  const told = html => words(strip(html));
  const recorded = told(demoHtml(readIncident(JSON.parse(readFileSync(INCIDENTS.first.file, 'utf8')))));
  assert.match(recorded, /AI AI investigation by .*, recorded 2026-12-25\. The AI chose what to look up.*No AI runs while you are here\. This is one of three recorded runs, and they did not all end the same way\. People worded the checks and findings you read\. .*Code Ordinary code .*Simulation The store.*made up\. Beforehand, a simulator carried out each decision/);
  assert.match(told(page()), /AI Example investigation written by hand\. No AI ran\. Code Ordinary code checks that the figures agree/);
  assert.doesNotMatch(told(page()), /The AI|a simulator|People|raises the alert|works out every figure/);
  const watched = told(demoHtml(readIncident(JSON.parse(readFileSync(INCIDENTS.second.file, 'utf8')))));
  assert.match(watched, /made up\. Beforehand, a simulator ran a copy of this store through the next 48 hours, with nothing changed\./);
  assert.doesNotMatch(watched, /your choice|each decision/);
  // One decision was not prepared, so it does not say that each was carried out.
  const raw = JSON.parse(readFileSync(INCIDENTS.first.file, 'utf8'));
  raw.branches.approve = null;
  assert.doesNotMatch(told(demoHtml(readIncident(raw))), /a simulator carried/);
  assert.match(told(demoHtml(readIncident(raw))), /made up\. What follows each decision was prepared in a simulator\./);
});

// What a reader sees, without the page's style, script and evidence templates.
const shown = html => words(html.replace(/<(style|script|template).*?<\/\1>/gs, ''));

test('the second incident is offered only once the first is finished, and without its answer', async () => {
  const html = await GET().text(), offers = name => screen(html, name).match(/<div data-next>.*?<\/div>/s)?.[0];
  assert.equal(html.match(/data-next>/g).length, 2);
  for (const name of ['later', 'reject']) {
    assert.match(offers(name), /<a class="go" href="\/runs\/merchant\/second">See the second incident<\/a>/, name);
    assert.doesNotMatch(offers(name), /traffic|visit|no[- ]change|nothing/i);
    // The first store can be left with a broken connection, so the second incident is not that store's.
    assert.match(offers(name), /at a different store/);
  }
  const rest = shown(html.replace(/<div data-next>.*?<\/div>/gs, ''));
  assert.doesNotMatch(rest, /(?:second|next|another|other|more) incident|incidents|coming soon|no[- ]change/i);
  // An incident with none after it offers nothing, and with none before it has nothing to compare.
  assert.doesNotMatch(await GET_SECOND().text(), /See the second incident/);
  assert.doesNotMatch(page(), /data-next>|<a /);
});

const recorded = which => readIncident(JSON.parse(readFileSync(INCIDENTS[which].file, 'utf8')));
const both = (edit = () => {}) => { const incident = structuredClone(recorded('first')); edit(incident); return demoHtml(recorded('second'), { before: { incident, href: '/runs/merchant' } }); };

test('the last incident closes with what the two show, true whatever the visitor chose, and says who built the demo', async () => {
  const html = await GET_SECOND().text(), closing = html => folds(screen(html, 'later')).find(f => f[0] === 'What the two incidents show')[1];
  assert.match(words(closing(html)), /at a different store, .*7 orders worth ₹27,247\.47, .*would still leave ₹87,993\.81 of the drop unexplained\. .*nothing to repair.*does not prove that a revenue drop is solved/);
  // This page cannot know what was chosen in the first incident, or whether it was opened. Nor did either problem end.
  assert.doesNotMatch(words(closing(html)), /\byou\b|approv|reject|recover|is back|\bended\b|was fixed/i);
  // The figures are the first incident's own.
  assert.match(words(closing(both(i => { i.proposal.orders.length = 1; i.proposal.recoverable_paise = 100000; i.gap.unexplained_paise = 200000; }))), /1 order worth ₹1,000, .*leave ₹2,000 of/);
  // The last thing on the last screen, and nowhere before it.
  assert.match(screen(html, 'later'), /<div data-next><a href="\/runs\/merchant">Go to the first incident<\/a>\s*<p>Built by mysticxrd\. <a href="https:\/\/github\.com\/mysticxrd\/CrossSignal">See the code<\/a><\/p><\/div><\/div><\/section>$/);
  assert.equal(html.match(/data-next>/g).length, 1);
  for (const other of [await GET().text(), page(), second()]) assert.doesNotMatch(other, /Built by/);
});

test('the last account covers both incidents, and is refused when they were not made alike', async () => {
  const account = html => words(strip(html));
  assert.match(account(await GET_SECOND().text()), /AI AI investigation by .*, recorded 2026-12-27\. The first incident was recorded 2026-12-25\. In both incidents, an AI .*No AI runs while you are here.*Code In both incidents, .*Simulation Both stores, .*made up\. .*each decision in the first incident .*this store through the next 48 hours, with nothing changed/);
  assert.doesNotMatch(account(await GET().text()), /both|incident/i);
  for (const edit of [i => { i.source.investigation.kind = 'handwritten'; }, i => { i.source.consequences.kind = 'handwritten'; }, i => { i.branches.reject = null; }]) assert.throws(() => both(edit), /One account of two incidents/);
});

// The handwritten second incident, whose figures tests may change.
const second = (edit = () => {}) => { const raw = JSON.parse(readFileSync(NO_CHANGE, 'utf8')); edit(raw); return demoHtml(readIncident(raw)); };

test('each incident carries only its own disclosure', async () => {
  const [first, next] = [await GET().text(), await GET_SECOND().text()].map(shown);
  assert.notEqual(...[await GET().text(), await GET_SECOND().text()].map(html => html.match(/<title>(.*?)<\/title>/)[1]));
  assert.match(first, /AI investigation by .*recorded 2026-12-25.*a simulator carried out each decision on its own copy of this store/);
  assert.doesNotMatch(first, /written by hand|No AI ran/);
  assert.match(next, /No real money moves.*AI investigation by .*recorded 2026-12-27.*a simulator carried out each decision in the first incident.*with nothing changed/);
  assert.doesNotMatch(next, /written by hand|not prepared|[Yy]our choices/);
  assert.match(shown(second()), /Example investigation written by hand\. No AI ran\. .*What follows was written by hand\./);
});

test('with no change recommended, nothing asks for a decision or hints that one is missing', () => {
  const html = second(), card = screen(html, 'decision');
  assert.match(words(card), /Change nothing and keep watching .*nothing to repair in your store\. .*₹1,26,000 of the drop stays unexplained/);
  assert.deepEqual(goes(card), ['later', 'answer']);
  assert.match(screen(html, 'answer'), /See the recommendation/);
  assert.doesNotMatch(html, /<button[^>]*(?:data-decide| disabled)/);
  assert.doesNotMatch(shown(html), /approv|reject|decision|decide|\bfix\b|proposed|not available/i);
  // With no follow-up prepared the card says so, and offers no clock to move.
  const none = second(raw => { raw.branches.monitor = null; });
  assert.deepEqual(goes(screen(none, 'decision')), ['answer']);
  assert.match(words(screen(none, 'decision')), /has not been prepared yet/);
  assert.match(shown(none), /What follows is not prepared yet/);
});

test('the recorded second incident ends 48 hours after its recommendation, and names each piece of evidence', async () => {
  const html = await GET_SECOND().text();
  assert.deepEqual([...html.matchAll(/data-screen="([^"]+)"/g)].map(m => m[1]), ['alert', 'answer', 'decision', 'later']);
  assert.match(words(screen(html, 'decision')), /Change nothing and keep watching .*₹1,34,598 of the drop stays unexplained .*Move the clock 48 hours forward/);
  assert.match(atFirst(screen(html, 'later')), /^After 48 hours, revenue is back, and no orders got stuck Usual ₹3,02,047 First day ₹4,57,175 Second day Nothing shows that the drop’s cause has gone Nothing in your store was changed\. See how/);
  assert.match(words(screen(html, 'later')), /First day ₹3,02,046\.87 33\.53% above .*Second day ₹4,57,174\.85 12\.1% above .*2026-11-21 00:00 IST .*Still unknown .*Why fewer people visited .*coupon codes were meant to work/);
  const learned = checks(html, 5).map(f => words(f[1]));
  assert.match(learned[2], /Evidence: 39 delivered messages/);
  assert.match(learned[3], /Evidence: Change of 12 November/);
  assert.match(learned[4], /Evidence: Message of 15 November, 22:17 ?Message of 17 November, 17:35 ?Message of 17 November, 18:26 ?Message of 18 November, 16:49/);
  // The one other problem the investigation raised is a finding, and stays only as certain as its evidence.
  assert.match(plain(fold(html, 'Other likely problems')), /refusing coupon codes.*Likely, but/);
  assert.match(plain(fold(html, 'Still unknown')), /coupon codes were meant to work.*Unknown:/);
  // The account says that the AI decided what to recommend, which is no decision of the visitor's.
  assert.doesNotMatch(shown(html.replace(strip(html), '')), /approv|reject|decision|decide|\bfix\b|proposed|msg_/i);
});

test('48 hours after changing nothing, revenue is back and why visits fell is still unknown', () => {
  const monitor = (edit = () => {}) => screen(second(edit), 'later'), earn = paise => raw => { raw.branches.monitor.windows.forEach(w => { w.revenue_paise = paise; }); };
  assert.match(words(monitor()), /^ ?After 48 hours, revenue is back, and no orders got stuck .*First day ₹4,18,500 7% below the usual ₹4,50,000.*Second day ₹4,41,000 2% below .*Still unknown .*They do not answer: Why fewer people visited your store on 9 December\./);
  // Whatever the revenue did, and only what the findings left unknown.
  assert.match(atFirst(monitor(earn(30000000))), /^After 48 hours, revenue is still down, but no orders got stuck Usual ₹3,00,000 First day ₹3,00,000 Second day Nothing in your store was changed See how this was worked out Still unknown/);
  assert.match(atFirst(monitor(raw => { raw.branches.monitor.newly_stuck = stuckOrders(2, 50000); })), /is back, but 2 orders got stuck .*₹1,000 Both days: paid, uncounted/);
  assert.doesNotMatch(words(monitor(raw => { raw.findings.pop(); })), /still unknown/i);
});

test('a partly applied fix still says 48 hours later which orders it left out, and counts only the others', () => {
  const some = raw => { raw.branches.approve.applied = [1041, 1042, 1043, 1044]; };
  assert.match(end('later', some), /2 orders worth ₹4,000 are still marked as unpaid in your store The fix did not change them\. .*See the 2 orders still marked as unpaid/);
  assert.match(result('later', some), /Order 1045: ₹1,000 Order 1046: ₹3,000 Together, ₹4,000\. .*includes ₹8,000 from the 4 orders marked as paid/);
  assert.doesNotMatch(result('later', some), /Order 104[1-4]/);
});

test('the page brings its own font and colours, and asks for nothing from anywhere', async () => {
  for (const html of [await GET().text(), await GET_SECOND().text()]) {
    const style = html.match(/<style>.*?<\/style>/s)[0];
    assert.deepEqual([...style.matchAll(/url\((.{22})/g)].map(m => m[1]), ['data:font/woff2;base64,'.slice(0, 22)]);
    assert.doesNotMatch(html, /@import|<link|<img|src="/);
  }
});

// The deployed Worker has no disk, so a file read as a module loads would break the page there and nowhere else.
test('nothing the page loads reads a file as it loads, sends a request or reads a key', () => {
  const reached = [...new Set(['app/runs/merchant/route.ts', 'app/runs/merchant/second/route.ts'].flatMap(file => reachedFrom(file)))];
  assert.ok(reached.includes('e1/merchant-evidence-html.mjs'), 'the walk follows imports');
  // The one that can read a file does so only when loadDaily is called, and the page never calls it.
  assert.deepEqual(reached.filter(file => /node:fs/.test(readFileSync(file, 'utf8'))), ['db/benchmark/ga4-daily.mjs']);
  assert.deepEqual(reached.filter(file => /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|process\.env/.test(readFileSync(file, 'utf8'))), []);
});

test('the public gate serves both pages to a read and refuses anything else', async () => {
  for (const [path, get, html] of [['', GET, demoHtml(recorded('first'), { next: '/runs/merchant/second' })], ['/second', GET_SECOND, both()]]) {
    const gate = method => publicReplayGate(new Request(`https://crosssignal.example.workers.dev/runs/merchant${path}`, { method }));
    assert.equal(gate('GET'), null);
    assert.equal(gate('HEAD'), null);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(gate(method).status, 405, method);
    const response = get();
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(await response.text(), html);
  }
});
