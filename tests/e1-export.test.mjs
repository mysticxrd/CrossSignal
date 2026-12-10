import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { canonicalJson } from '../e1/canonical.mjs';
import { exportBatch, knownValues, leaks, maskString, MASK_VERSION, writeExport } from '../e1/export.mjs';
import { cardinality, sha256, verifyChain, ZERO } from '../e1/run-log.mjs';
import { main } from '../scripts/e1-export.mjs';

const fixtures = fileURLToPath(new URL('./fixtures/e1-runlogs/v1/', import.meta.url));
const USER = 'zz-test-user';
const read = file => readFileSync(join(fixtures, file), 'utf8');
const eventsOf = text => verifyChain(text).events;
const proposed = () => eventsOf(read('proposed.jsonl'));
const at = (events, type, n = 0) => events.filter(e => e.type === type)[n];

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'e1-export-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const chained = events => {
  let prev = ZERO;
  return `${events.map((e, seq) => { const line = canonicalJson({ ...without(e, ['seq', 'prev']), seq, prev }); prev = sha256(line); return line; }).join('\n')}\n`;
};
// A batch folder holding both fixtures, with `change(events)` applied to proposed.jsonl and the chain rebuilt.
function batchWith(t, change = () => {}) {
  const dir = tempDir(t), events = proposed();
  change(events);
  writeFileSync(join(dir, 'proposed.jsonl'), chained(events));
  writeFileSync(join(dir, 'no-action.jsonl'), read('no-action.jsonl'));
  return dir;
}
// Strings replaced by their type, so two logs compare on keys, numbers and structure alone.
const shape = value => typeof value === 'string' ? 'string' : Array.isArray(value) ? value.map(shape)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)])) : value;
const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const fields = e => without(e, ['seq', 'prev', 'masked']);

test('the fixtures export twice to the committed manifest, with every email and phone masked', () => {
  const first = exportBatch(fixtures, { username: USER }), second = exportBatch(fixtures, { username: USER });
  assert.deepEqual(second, first);
  assert.equal(first.manifest, read('export-manifest.json'));
  assert.equal(JSON.parse(first.manifest).mask_version, MASK_VERSION);

  const original = read('proposed.jsonl'), known = knownValues(eventsOf(original));
  assert.equal(known.length, 34);
  const before = leaks(original, { known });
  assert.equal(before.filter(h => h.kind === 'email').length, 17);
  assert.equal(before.filter(h => h.kind === 'phone').length, 17);

  const masked = first.files.find(f => f.name === 'dev-05-r1-1a0afbad3fc2.jsonl').text;
  assert.deepEqual(leaks(masked, { known }), []);
  assert.match(masked, /"email":"t•••••@example\.com"/);
  assert.match(masked, /"phone":"71•••••643"/);
  const chain = verifyChain(masked), originalChain = verifyChain(original);
  assert.ok(chain.ok);
  assert.deepEqual(cardinality(chain.events), []);
  assert.deepEqual(chain.events[0].masked, { mask_version: MASK_VERSION, original_head: originalChain.head, original_sha256: sha256(original) });
  // Same events, keys and numbers: only string contents changed.
  assert.deepEqual(chain.events.map(e => shape(fields(e))), originalChain.events.map(e => shape(fields(e))));
  const entry = JSON.parse(first.manifest).runs.find(r => r.run_id === chain.events[0].run_id);
  assert.deepEqual(entry.masked, { sha256: sha256(masked), head: chain.head, bytes: Buffer.byteLength(masked) });
  assert.deepEqual(entry.original, { sha256: sha256(original), head: originalChain.head, bytes: Buffer.byteLength(original) });
});

test('a digit run inside a hash, an op key or a longer number is never read as a phone', () => {
  for (const text of ['op_9876543210abcdef', 'pay_Cc9876543210', '987654321012', `${'9876543210'}${'a'.repeat(54)}`]) {
    assert.equal(maskString(text), text);
    assert.deepEqual(leaks(text), []);
  }
  assert.equal(maskString('call 9876543210, or 98765-43210'), 'call 98•••••210, or 98•••••210');
  assert.equal(maskString('09876543210 or 987-654-3210 or +91 98765 43 210'), '98•••••210 or 98•••••210 or +91 98•••••210');
});

test('prose and free-text arguments are not leaks: an Authorization heading, an email argument that is not an address', () => {
  assert.deepEqual(leaks('{"reasoning":"Late Authorization: payment authorized after the timeout"}'), []);
  assert.deepEqual(leaks('"role":"user" dev-05-r1', { username: 'user' }), []);
  const args = JSON.stringify({ email: 'zara.khan', phone: '43210' });
  assert.deepEqual(knownValues([{ type: 'call_intent', arguments: args }]), []);
  assert.deepEqual(knownValues([{ type: 'call_intent', arguments: JSON.stringify({ email: 'Zara@Shop.in', phone: '+91 98765 43210' }) }]),
    ['+91 98765 43210', 'Zara@Shop.in']);
});

test('an email or phone in any string is masked: result text, reasoning, content, tool arguments, an event field', t => {
  const plant = ' write to zara.khan@shop.in or +91 98765 43210';
  const dir = batchWith(t, events => {
    at(events, 'call_outcome').result += plant;
    const message = at(events, 'send_outcome').response.choices[0].message;
    message.reasoning += plant;
    message.content = `Done.${plant}`;
    message.tool_calls[0].function.arguments = message.tool_calls[0].function.arguments.replace('}', `,"note":"${plant}"}`);
    at(events, 'proposal').note = plant;
  });
  const { files } = exportBatch(dir, { username: USER }), text = files.map(f => f.text).join('');
  assert.ok(!text.includes('zara.khan') && !text.includes('98765'));
  assert.equal(text.split('z•••••@shop.in').length - 1, 5);
  assert.equal(text.split('+91 98•••••210').length - 1, 5);
});

const LEAKS = [
  ['an email as an object key', 'email', e => { at(e, 'proposal').side = { 'zara.khan@shop.in': 1 }; }],
  ['a phone as a number', 'phone', e => { at(e, 'proposal').contact = 9876543210; }],
  ['a phone in the run id, which names the file', 'phone', e => { e[0].run_id = 'dev-05-r1-9876543210'; }],
  ['a Google key', 'google_key', e => { at(e, 'send_outcome').response.choices[0].message.reasoning += ` AIza${'Q'.repeat(35)}`; }],
  ['an sk- key', 'sk_key', e => { at(e, 'call_outcome').result += ' sk-abcdefghijklmnopqrstuv'; }],
  ['a bearer token', 'bearer_token', e => { at(e, 'call_outcome').result += ' Bearer abcdefghijklmnopqrstuv'; }],
  ['an Authorization header', 'authorization_header', e => { at(e, 'proposal').headers = { Authorization: 'x' }; }],
  ['a JWT', 'jwt', e => { at(e, 'proposal').note = 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0'; }],
  ['a Windows path', 'windows_path', e => { at(e, 'proposal').note = 'C:\\work\\run.jsonl'; }],
  ['a home path', 'posix_path', e => { at(e, 'proposal').note = 'see /home/merchant/logs'; }],
  ['a workspace path', 'posix_path', e => { at(e, 'proposal').note = 'read /workspace/company-private/customer-data.json'; }],
  ['a provider key as the run id, which names the file', 'sk_key', e => { e[0].run_id = 'sk-abcdefghijklmnopqrstuv'; }],
  ['the username', 'username', e => { at(e, 'proposal').note = `exported by ${USER}`; }],
  ['the provider key', 'provider_key', e => { at(e, 'proposal').note = 'key nb-test-secret-0123456789'; }],
  // A known phone written in pairs escapes the phone shape; the known-value layer still finds it.
  ['a known phone in another format', 'known_value', e => {
    const { phone } = e.find(x => x.type === 'op_intent' && x.before?.customer).before.customer;
    at(e, 'proposal').note = phone.match(/../g).join(' ');
  }],
];

for (const [what, kind, change] of LEAKS) {
  test(`${what} survives the mask, so the whole batch is refused naming ${kind} and never the value`, t => {
    const dir = batchWith(t, change);
    assert.throws(() => exportBatch(dir, { username: USER, secrets: ['nb-test-secret-0123456789'] }), error => {
      assert.match(error.message, new RegExp(`^export_refused: .*: ${kind}\\b`));
      for (const value of ['zara.khan', '9876543210', 'AIza', 'abcdefghijklmnop', USER, 'nb-test-secret', 'eyJ', 'merchant', 'company-private']) {
        assert.ok(!error.message.includes(value), `the refusal printed ${value}`);
      }
      return true;
    });
  });
}

test('a refusal writes neither the masked copies nor the manifest', async t => {
  const dir = batchWith(t, e => { at(e, 'proposal').contact = 9876543210; }), out = tempDir(t);
  await assert.rejects(main(['fixture', '--from', dir, '--out', join(out, 'masked'), '--manifest', join(out, 'm.json')]), /export_refused/);
  assert.ok(!existsSync(join(out, 'masked')) && !existsSync(join(out, 'm.json')));
  await assert.rejects(main(['other', '--from', fixtures, '--out', join(out, 'masked'), '--manifest', join(out, 'm.json')]),
    /export_refused: the logs belong to another batch than other/);
});

test('logs that cannot be masked safely are refused: a broken chain, no simulated banner, a held-out case, a mixed batch', t => {
  const broken = tempDir(t);
  writeFileSync(join(broken, 'proposed.jsonl'), read('proposed.jsonl').replace('Tanvi', 'Tanva'));
  assert.throws(() => exportBatch(broken, { username: USER }), /export_refused: log 1 of 1: breaks its hash chain at seq \d+/);
  for (const [change, reason] of [
    [e => { e[0].world = 'real'; }, /world: "simulated"/],
    [e => { e[0].case_id = 'held-01'; }, /not a development case/],
    [e => { e[0].batch = 'other'; }, /its batch differs from the first log/],
    [e => { e[0].run_id = 'dev-05-r2-17e0c7512636'; }, /run id is not a unique plain name/],
    [e => { e[0].batch = '..'; }, /batch is not a plain name/],
  ]) assert.throws(() => exportBatch(batchWith(t, change), { username: USER }), reason);
});

test('a second write of the same export is unchanged; different bytes are refused, never overwritten', t => {
  const out = tempDir(t), paths = { out: join(out, 'masked'), manifestPath: join(out, 'm.json') };
  const result = exportBatch(fixtures, { username: USER });
  assert.deepEqual(writeExport(result, paths), [`${paths.out}: 2 masked run log(s)`, `${paths.manifestPath}: written`]);
  assert.deepEqual(writeExport(result, paths), [`${paths.out}: unchanged`, `${paths.manifestPath}: unchanged`]);
  writeFileSync(join(paths.out, result.files[0].name), 'changed\n');
  assert.throws(() => writeExport(result, paths), /already holds a different export/);
  const other = join(out, 'other');
  assert.throws(() => writeExport({ ...result, manifest: '{}\n' }, { ...paths, out: other }), /already holds a different manifest/);
  assert.ok(!existsSync(other), 'a refused manifest leaves no masked copies behind');
});

test('a phone after an escaped newline inside a JSON-in-string result is masked', t => {
  const dir = batchWith(t, events => {
    const outcome = at(events, 'call_outcome'), result = JSON.parse(outcome.result);
    result.note = 'Please call\n9876543210';
    outcome.result = JSON.stringify(result);
  });
  const text = exportBatch(dir, { username: USER }).files.map(f => f.text).join('');
  assert.ok(!text.includes('9876543210'));
  assert.ok(text.includes('98•••••210'));
});

test('a batch holding a run and its -a2 restart writes once and is unchanged the second time', t => {
  const dir = batchWith(t), events = eventsOf(read('no-action.jsonl')), out = tempDir(t);
  events[0].run_id = `${proposed()[0].run_id}-a2`;
  writeFileSync(join(dir, 'no-action.jsonl'), chained(events));
  const result = exportBatch(dir, { username: USER }), paths = { out: join(out, 'masked'), manifestPath: join(out, 'm.json') };
  assert.deepEqual(result.files.map(f => f.name), ['dev-05-r1-1a0afbad3fc2.jsonl', 'dev-05-r1-1a0afbad3fc2-a2.jsonl']);
  writeExport(result, paths);
  assert.deepEqual(writeExport(result, paths), [`${paths.out}: unchanged`, `${paths.manifestPath}: unchanged`]);
});
