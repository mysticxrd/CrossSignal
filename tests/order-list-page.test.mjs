import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { pageData } from '../showcase/order-list/data.mjs';
import { choice, view } from '../showcase/order-list/view.mjs';

const recorded = () => JSON.parse(readFileSync(new URL('../merchant-demo/incidents/paid-but-pending-recorded.json', import.meta.url), 'utf8'));
const words = html => html.split('<details>')[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('the page shows the recorded orders and what they leave unexplained', () => {
  const D = pageData(), text = words(view(D, 'open'));
  assert.deepEqual(D.orders.map(o => o.id), [10836, 10839, 10841, 10843, 10846, 10847, 10849]);
  assert.match(text, /24 hours to 3 pm on 18 November, revenue was ₹1,15,241 \(26%\) lower than a week earlier\. These orders explain ₹27,247\. The other ₹87,994 is unexplained\./);
  assert.match(text, /Untick them\. We can miss part refunds\./);
  assert.match(view(D, 'open'), /Likely cause, not confirmed/);
  assert.match(view(D, 'open'), /AI investigation by deepseek-ai\/DeepSeek-V4\.1-Flash-1017, recorded 2026-12-25\./);
});

test('an approval counts from now on and never raises the day of the drop', () => {
  const text = words(view(pageData(), 'done'));
  assert.match(text, /7 orders marked as paid This adds ₹27,247 to your store’s revenue from now on\. The ₹3,32,831 it counted in the 24 hours to 3 pm on 18 November stays the same\./);
  assert.doesNotMatch(text, /3,60,07/);
  assert.match(text, /₹87,994 of the drop is still unexplained/);
});

test('an unticked order is left out of the button, the sum and the result', () => {
  const D = pageData(), off = new Set([10841]), text = words(view(D, 'done', off));
  assert.deepEqual(choice(D, off), { ready: true, button: 'Mark 6 orders as paid', effect: 'Adds ₹24,671 to your revenue. Nobody is charged again. It won’t fix the cause.' });
  assert.match(text, /6 orders marked as paid This adds ₹24,671 .* You left #10841 as unpaid\./);
  assert.deepEqual([...text.matchAll(/#(\d+) [\d:]+ [ap]m [\d:]+ [ap]m (Paid|Unpaid)/g)].filter(m => m[2] === 'Unpaid').map(m => m[1]), ['10841']);
  assert.equal(choice(D, new Set(D.orders.map(o => o.id))).ready, false);
});

test('leaving the orders changes nothing', () => {
  const text = words(view(pageData(), 'left'));
  assert.match(text, /Nothing was changed/);
  assert.equal(text.match(/Unpaid/g).length, 7);
});

test('a figure that does not fit the recording stops the build', () => {
  const order = recorded(), gap = recorded();
  order.history.orders.find(o => o.status === 'processing' && o.placed_at > order.alert.dip_window.from).paise += 1;
  gap.alert.gap_paise += 1;
  assert.throws(() => pageData(order), /do not add up/);
  assert.throws(() => pageData(gap), /gap_paise/);
});
