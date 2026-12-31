// The dashboard's colours, held to WCAG contrast: words to 4.5 to 1, and what is only drawn to 3 to 1, by day and at night.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DASHBOARD_STYLE } from '../merchant-demo/dashboard-style.mjs';
import { PAINT } from '../merchant-demo/style.mjs';

const named = css => Object.fromEntries([...css.matchAll(/--([a-z-]+):(#[0-9a-f]{6})\b/g)].map(m => [m[1], m[2]]));
const [day, night] = PAINT.split('@media (prefers-color-scheme:dark)').map(named), schemes = { day, night: { ...day, ...night } };
const light = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };
// Each colour, and every ground it is put on.
const WORDS = { ink: ['page', 'paper', 'rule', 'action-soft'], muted: ['page', 'paper', 'rule', 'action-soft'], action: ['page', 'paper', 'action-soft'], 'on-action': ['action'], 'on-strip': ['strip'] };
const DRAWN = { counted: ['page', 'paper'], took: ['paper'], slip: ['page', 'paper'] };

test('contrast is measured as WCAG defines it', () => {
  assert.equal(contrast('#ffffff', '#000000'), 21);
  assert.equal(contrast('#767676', '#ffffff').toFixed(2), '4.54');
});

for (const [when, colours] of Object.entries(schemes)) test(`every colour can be read or seen on its ground: ${when}`, () => {
  const weak = [[WORDS, 4.5], [DRAWN, 3]].flatMap(([pairs, least]) => Object.entries(pairs).flatMap(([on, grounds]) => grounds
    .map(ground => [on, ground, contrast(colours[on], colours[ground])]).filter(([, , ratio]) => !(ratio >= least)).map(([a, b, ratio]) => `${a} on ${b}: ${ratio.toFixed(2)}, needs ${least}`)));
  assert.deepEqual(weak, []);
});

test('the page takes its colours from the palette, by names the palette has', () => {
  const rules = DASHBOARD_STYLE.slice(PAINT.length), known = new Set([...PAINT.matchAll(/--([a-z-]+):/g)].map(m => m[1]));
  assert.deepEqual([...new Set([...rules.matchAll(/var\(--([a-z-]+)/g)].map(m => m[1]))].filter(name => !known.has(name) && name !== 'end'), []); // --end is a length, set on each row
  assert.deepEqual(rules.match(/#[0-9a-f]{3,8}\b/gi), null);
});

// The browser check asks the same of what is really painted, the evidence panel's own rules included.
test('indigo marks only what can be pressed or is chosen, and type comes in six sizes', () => {
  const rules = [...DASHBOARD_STYLE.slice(PAINT.length).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim(), body]);
  const indigo = rules.filter(([, body]) => /var\(--action/.test(body)).map(([selector]) => selector), control = /:focus-visible|\[aria-(current|pressed|selected)=true\]|\.ways \.main|summary|\ba\b|\[data-(open|claim)\]|\.link/;
  assert.ok(indigo.length > 5);
  assert.deepEqual(indigo.flatMap(selector => selector.split(',')).filter(selector => !control.test(selector)), []);
  assert.deepEqual([...new Set(rules.flatMap(([, body]) => [...body.matchAll(/font(?:-size)?:(\d[\d.]*)px/g)].map(m => Number(m[1]))))].sort((a, b) => a - b), [14, 16, 18, 22, 30, 44]);
});
