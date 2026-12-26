import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GET } from '../app/runs/merchant/route.ts';
import { readIncident } from '../merchant-demo/incident.mjs';
import { demoHtml } from '../merchant-demo/page.mjs';
import { EXAMPLE } from '../scripts/merchant-demo-example.mjs';
import { RECORDED } from '../scripts/merchant-demo-recorded.mjs';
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
    ...['check-1', 'check-2', 'check-3', 'check-4', 'findings', 'decision'].map(name => [name, true])]);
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

test('the findings are grouped by how certain they are, and keep every check readable', () => {
  const findings = words(screen(page(), 'findings')), { steps } = JSON.parse(readFileSync(EXAMPLE, 'utf8'));
  let at = 0;
  for (const text of ['Confirmed A record or report says this. It does not prove what caused the drop. Six orders', 'Together', 'Likely', 'The store probably',
    'Unknown', 'Why the other', ...steps.flatMap(s => [s.checked, s.why, s.learned])]) {
    at = findings.indexOf(text, at);
    assert.notEqual(at, -1, `${text} is missing or out of order`);
  }
});

test('a finding moves group with the claim behind it, and an empty group is not shown', () => {
  const headings = edit => [...screen(page(edit), 'findings').matchAll(/<h2>(.*?)<\/h2>/g)].map(m => m[1]);
  assert.deepEqual(headings(), ['Confirmed', 'Likely', 'Unknown', 'Every check behind this']);
  assert.deepEqual(headings(raw => { for (const f of raw.findings) f.claim = null; }), ['Unknown', 'Every check behind this']);
});

test('each part of the gap is shown as what it is, and the unexplained part whenever there is one', () => {
  const incident = readIncident(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  const parts = (explained_paise, untimed_paise, unexplained_paise) => [...screen(demoHtml({ ...incident, gap: { explained_paise, untimed_paise, unexplained_paise } }), 'findings')
    .matchAll(/<dt>(.*?)<\/dt><dd><b>(.*?)<\/b>/g)].map(m => m.slice(1));
  assert.deepEqual(parts(1200000, 0, 2000000), [['Explained', '₹12,000'], ['Unexplained', '₹20,000']]);
  assert.deepEqual(parts(900000, 300000, 2000000), [['Explained', '₹9,000'], ['Cannot be placed', '₹3,000'], ['Unexplained', '₹20,000']]);
  assert.deepEqual(parts(3200000, 0, 0), [['Explained', '₹32,000']]);
  // With no fix proposed, all of it is unexplained.
  const monitor = screen(page(raw => { raw.proposal = null; raw.branches = { monitor: null }; }), 'findings');
  assert.match(words(monitor), /less than a week earlier\. This is how much of that is explained\. Unexplained ₹32,000 /);
});

const decision = edit => screen(page(edit), 'decision');
const buttons = html => [...html.matchAll(/<button type="button" data-decide="(\w+)"( disabled)?.*?>(.*?)<\/button>/g)].map(m => [m[1], !!m[2], m[3]]);

test('the decision card works out every figure from the incident and lists the orders', () => {
  const { proposal } = JSON.parse(readFileSync(EXAMPLE, 'utf8')), card = decision(), text = words(card);
  for (const part of ['Mark 6 orders as paid in your store.', 'Worth ₹12,000', 'Unexplained ₹20,000', 'Nobody is charged again.', 'does not show that the revenue drop is solved']) assert.ok(text.includes(part), part);
  assert.deepEqual([...card.matchAll(/<li>Order (\d+): ₹([\d,.]+)<\/li>/g)].map(m => [Number(m[1]), Number(m[2].replace(/,/g, '')) * 100]), proposal.orders.map(o => [o.id, o.paise]));
  assert.deepEqual(goes(card), ['findings']);
  assert.deepEqual(goes(screen(page(), 'findings')), ['decision', 'check-1', 'alert']);
  // Changed after reading, as only the display is under test: one order, and a drop it covers.
  const incident = readIncident(JSON.parse(readFileSync(EXAMPLE, 'utf8')));
  const one = words(screen(demoHtml({ ...incident, gap: { explained_paise: 3200000, untimed_paise: 0, unexplained_paise: 0 },
    proposal: { ...incident.proposal, orders: incident.proposal.orders.slice(0, 1), recoverable_paise: 3200000 } }), 'decision'));
  assert.match(one, /Mark 1 order as paid .*Worth ₹32,000 The total of the 1 order it/);
  assert.doesNotMatch(one, /Unexplained|drop is solved|known to explain/);
  // Orders paid before the drop are worth fixing, and the card does not count them as part of it.
  const older = gap => words(screen(demoHtml({ ...incident, gap }), 'decision'));
  assert.match(older({ explained_paise: 900000, untimed_paise: 200000, unexplained_paise: 2100000 }), /Cannot be placed ₹2,000 .*Unexplained ₹21,000 .*Only ₹9,000 of the ₹12,000 is known to explain the drop/);
  assert.match(older({ explained_paise: 0, untimed_paise: 0, unexplained_paise: 3200000 }), /None of the ₹12,000 is known to explain the drop/);
});

test('the card shows both parts of a fix when there are two, and what one part leaves undone', () => {
  const both = words(decision(raw => { raw.proposal.actions = ['repair_connection', 'mark_orders_paid']; })), one = words(decision());
  assert.match(both, /Repair the connection .*Mark 6 orders as paid/);
  assert.doesNotMatch(both, /does not repair|turn(ed)? back on/);
  assert.match(one, /does not repair the connection/);
  assert.doesNotMatch(one, /Repair the connection/);
});

test('a choice names the simulated store and is unavailable when nothing was prepared for it', () => {
  const labels = ['Approve (simulated store)', 'Reject (simulated store)'];
  const states = edit => { const card = decision(edit), all = buttons(card); assert.deepEqual(all.map(b => b[2]), labels); return [...all.map(b => b[1]), card.match(/Not available yet: (.*?)\./)?.[1]]; };
  assert.deepEqual(states(), [false, false, undefined]);
  assert.deepEqual(states(raw => { raw.branches.reject = null; }), [false, true, 'Reject']);
  assert.deepEqual(states(raw => { raw.branches = { approve: null, reject: null }; }), [true, true, 'Approve and Reject']);
});

test('with no fix proposed there is nothing to approve', () => {
  const none = edit => { edit.proposal = null; edit.branches = { monitor: null }; };
  assert.deepEqual(buttons(decision(none)), []);
  assert.match(words(decision(none)), /No change is proposed .*nothing to approve\. Unexplained ₹32,000/);
  assert.match(screen(page(none), 'findings'), /See the decision/);
});

test('the public gate serves the page to a read and refuses anything else', async () => {
  const gate = method => publicReplayGate(new Request('https://crosssignal.example.workers.dev/runs/merchant', { method }));
  assert.equal(gate('GET'), null);
  assert.equal(gate('HEAD'), null);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(gate(method).status, 405, method);
  const response = GET();
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(await response.text(), demoHtml(readIncident(JSON.parse(readFileSync(RECORDED, 'utf8')))));
});
