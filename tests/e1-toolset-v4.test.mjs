// Ticket 45C2: prompt version 4 and toolset version 4, propose with claims, beside a frozen version 3.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { harnessVersion } from '../e1/batch.mjs';
import { figuresIn } from '../e1/figures.mjs';
import { AGENT_PROMPT, PROMPTS, PROMPT_V3, toolsetOf } from '../e1/prompt.mjs';
import { sha256 } from '../e1/run-log.mjs';
import { TOOLSET, TOOLSET_HASH } from '../e1/tools/index.mjs';
import { MAX_CLAIMS, TOOLSET_V4, TOOLSET_V4_HASH, TOOLS_V4, placeholderProblems, resolveProposalClaims } from '../e1/toolset-v4.mjs';

const v3 = JSON.parse(readFileSync(new URL('../e1/prompt-v3.json', import.meta.url), 'utf8'));
const now = JSON.parse(readFileSync(new URL('../e1/development-keys.json', import.meta.url), 'utf8')).cases[0].key.now;
// A backend that answers only the clock: a proposal with no effects and no asks reads nothing else.
const backend = new Proxy({}, { get: (_, name) => {
  if (name === 'now') return async () => now;
  throw new Error(`no read expected: ${String(name)}`);
} });
const base = { cause: 'other', cause_note: null, summary: 'Paid orders: {c1}.', evidence_ids: [], effects: [], recheck_at: null, side_findings: [], asks: [] };
const claim = (id, more = {}) => ({ id, source: { tool: 'store_revenue', from: now - 86400, to: now }, filters: [{ key: 'orders', value: 'paid' }],
  measure: 'count', unit: 'orders', period: 'window', operation: 'value', whole: null, precision: 0, ...more });

// The freeze: if this fails, something under e1/tools, the loop's settings or the frozen text changed, and a batch run
// under prompt version 3 (dev-2, and dev-3 if it runs under it) would no longer replay. Put the change in version 4.
test('version 3 is frozen: its text, its toolset and its harness version are the ones stored when it was frozen', () => {
  assert.equal(sha256(PROMPT_V3), v3.prompt_version);
  assert.equal(PROMPTS.v3, PROMPT_V3);
  assert.equal(TOOLSET_HASH, v3.toolset_version, 'e1/tools changed: version 3\'s toolset is frozen');
  assert.equal(toolsetOf(PROMPT_V3).toolset, TOOLSET);
  assert.equal(harnessVersion({ system: PROMPT_V3 }), v3.harness_version);
});

// Summary formats are compared on agent runs, so version 4 changes nothing but how figures are written.
test('version 4 is version 3 with one line changed, the summary\'s, and one added, the claims\'', () => {
  const before = PROMPT_V3.split('\n'), after = AGENT_PROMPT.split('\n');
  const changed = before.filter(l => !after.includes(l)), added = after.filter(l => !before.includes(l));
  assert.deepEqual(changed.map(l => l.slice(0, 10)), ['- summary:']);
  assert.deepEqual(added.map(l => l.slice(0, 10)), ['- summary:', '- claims: ']);
  assert.equal(after.length, before.length + 1);
  // Ticket 45D: code writes the whole statement, so the placeholder stands for it, not for a bare number.
  assert.ok(added[0].includes('write each statement of a figure as a claim\'s placeholder, such as {c1}, standing for the whole statement'));
  assert.ok(added[1].includes('a claim code cannot work out is shown as uncertain, with why, and the proposal stands'));
  assert.equal(PROMPTS.v4, AGENT_PROMPT);
});

test('version 4 runs with toolset version 4: the same 21 tools in order, only propose changed, under its own harness', () => {
  assert.equal(toolsetOf(AGENT_PROMPT).toolset, TOOLSET_V4);
  assert.equal(toolsetOf(AGENT_PROMPT).hash, TOOLSET_V4_HASH);
  assert.notEqual(TOOLSET_V4_HASH, TOOLSET_HASH);
  assert.deepEqual(TOOLSET_V4.definitions.map(d => d.name), TOOLSET.definitions.map(d => d.name));
  TOOLSET_V4.definitions.forEach((d, i) => { if (d.name !== 'propose') assert.deepEqual(d, TOOLSET.definitions[i], d.name); });
  const propose = TOOLS_V4.find(t => t.name === 'propose'), old = TOOLSET.definitions.find(d => d.name === 'propose');
  assert.deepEqual(Object.keys(propose.schema.properties), [...Object.keys(old.schema.properties), 'claims']);
  assert.equal(propose.schema.properties.claims.maxItems, MAX_CLAIMS);
  assert.notEqual(harnessVersion({ system: AGENT_PROMPT }), harnessVersion({ system: PROMPT_V3 }));
  assert.equal(TOOLSET.claims, undefined, 'version 3 takes no claims, so its proposals carry none');
});

test('propose version 4 records a proposal with claims, and version 3 refuses one', async () => {
  const args = { ...base, claims: [claim('c1')] };
  const recorded = await TOOLSET_V4.call('propose', args, { backend });
  assert.equal(recorded.error, undefined);
  assert.deepEqual(recorded, await TOOLSET.call('propose', base, { backend }), 'the same record as version 3 gives without claims');
  assert.match((await TOOLSET.call('propose', args, { backend })).note, /not one of propose's/);
  assert.match((await TOOLSET_V4.call('propose', base, { backend })).note, /claims is missing/);
});

// A claim's content is the resolver's to judge; propose refuses its shape only, and a placeholder nothing can fill.
test('a claim the resolver will reject is no reason to refuse; a placeholder that names no claim is', async () => {
  const unread = claim('c1', { source: { tool: 'payment_outcomes', from: now - 3600, to: now }, measure: 'inr' });
  assert.equal((await TOOLSET_V4.call('propose', { ...base, claims: [unread] }, { backend })).error, undefined);
  const missing = await TOOLSET_V4.call('propose', { ...base, summary: '{c1} and {c2}, {c2} again', claims: [claim('c1')] }, { backend });
  assert.equal(missing.error.field, 'summary');
  assert.equal(missing.note, 'summary holds the placeholder {c2}, and no claim has that id. Call propose again with a claim for each placeholder.');
  // With version 3's own rules broken too, one refusal names them all, as version 3's propose does.
  const both = await TOOLSET_V4.call('propose', { ...base, summary: `{c3} ${'x'.repeat(1000)}`, claims: [] }, { backend });
  assert.deepEqual(both.error.fields, ['summary', 'summary']);
  assert.match(both.note, /^This proposal breaks 2 rules, each named below\..* summary is 1005 characters.* summary holds the placeholder \{c3\}/);
  assert.deepEqual(placeholderProblems('{c1} {c01} {x1} {c1}', []).map(p => p.note.split(',')[0]), ['summary holds the placeholder {c1}']);
  // A claim id is the model's own name for a placeholder, so a wrong one is told the names, not to copy one.
  const named = await TOOLSET_V4.call('propose', { ...base, claims: [claim('x1')] }, { backend });
  assert.match(named.note, /^claims\[0\]\.id must be one of c1, c2, .*c10\./);
});

// The resolver's own rules are tested in e1-claims.test.mjs; this is the wire shape: filters as key and value pairs.
test('claims resolve from the shape propose takes, and a key given twice is a reason, not a value', () => {
  const results = [{ tool: 'store_revenue', arguments: JSON.stringify({ from: now - 86400, to: now }), text: JSON.stringify({ result: {
    window: { from: 'a', to: 'b' }, week_before: { from: 'c', to: 'd' },
    rows: [{ orders: 'paid', window: { count: 7, inr: 700 }, week_before: { count: 10, inr: 1000 } },
      { orders: 'placed', window: { count: 9, inr: 900 }, week_before: { count: 12, inr: 1200 } }] } }) }];
  const [ok, twice, nowhere] = resolveProposalClaims([claim('c1'),
    claim('c2', { filters: [{ key: 'orders', value: 'paid' }, { key: 'orders', value: 'placed' }] }),
    claim('c3', { source: { tool: 'store_revenue', from: now - 3600, to: now } })], results);
  assert.deepEqual([ok.ok, ok.current, ok.source], [true, 7, 'results[0] store_revenue']);
  assert.deepEqual(twice, { id: 'c2', ok: false, reason: 'filters maps a row key to one value' });
  assert.deepEqual([nowhere.ok, nowhere.reason], [false, `no store_revenue call with from ${now - 3600} and to ${now} was read in this run`]);
});

// The 45B check stays advisory and reads summaries as before; a placeholder is where a figure will go, not one.
test('the figure check reads no number in a placeholder, and still reads one beside it', () => {
  assert.deepEqual(figuresIn('Paid orders {c1}; refunds {c12} of 40, {c0} and {7}.').map(f => f.value), [40, 0, 7]);
});
