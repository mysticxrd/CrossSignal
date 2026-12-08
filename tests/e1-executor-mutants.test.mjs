import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import fc from 'fast-check';
import { PROPERTY_SEEDS, runScenario, scenarioArb } from './helpers/e1-property.mjs';

const executorUrl = new URL('../e1/executor.mjs', import.meta.url);
const source = readFileSync(executorUrl, 'utf8').replaceAll('\r\n', '\n');
const mutants = [
  {
    name: 'no intent line',
    from: "open.get(op.key) ?? log.append('op_intent', intentOf(op)).seq",
    to: 'open.get(op.key) ?? log.seq',
    invariant: /^I1 only approved writes: .* landed with no earlier intent$/,
  },
  {
    name: 'mark-paid before capture',
    from: '  return { ops };',
    to: `  for (let i = 1; i < ops.length; i += 1) {
    const capture = ops[i - 1], mark = ops[i];
    if (capture.op === 'capture_payment' && mark.op === 'mark_paid' && capture.order_id === mark.order_id) {
      ops[i - 1] = mark;
      ops[i] = capture;
    }
  }
  return { ops };`,
    invariant: /^I3 order: .* before its own capture /,
  },
  {
    name: 'ignores a stop',
    from: 'const stopped = stopAt((await readControls(controls)).halt, op.key);\n    if (stopped) return stopped;',
    to: `const { halt } = await readControls(controls);
    const stopped = stopAt(halt === 'stop' ? null : halt, op.key);
    if (stopped) return stopped;`,
    invariant: /^I4 a halt holds: .* writes after the halt$/,
  },
  {
    name: 'resends a landed write',
    from: 'try { reply = await call(backend, op); }',
    to: `try {
    reply = await call(backend, op);
    if (reply?.ok && op.op === 'mark_paid') await call(backend, op);
  }`,
    invariant: /^I2 at most once: .* written twice$/,
  },
  {
    name: 'writes outside the proposal',
    from: '  return { ops };',
    to: `  if (!effect('enable_webhook')) {
    ops.unshift({ op: 'enable_webhook', effect: 'enable_webhook', key: opKey(nonce, 'enable_webhook', 'webhook'),
      before: await body(backend.fetchWebhook()) });
  }
  return { ops };`,
    invariant: /^I1 only approved writes: webhook is outside the approved proposal$/,
  },
];

async function loadMutant({ name, from, to }) {
  assert.equal(source.split(from).length, 2, `mutation must match exactly once: ${name}`);
  const url = new URL(executorUrl);
  url.searchParams.set('mutant', name);
  // A separate module instance keeps the real executor and its source file available to every other test.
  const hook = registerHooks({
    load(href, context, nextLoad) {
      if (href === url.href) return { format: 'module', source: source.replace(from, () => to), shortCircuit: true };
      return nextLoad(href, context);
    },
  });
  try {
    return await import(url.href);
  } finally {
    hook.deregister();
  }
}

test('the fixed seeds catch all five mutant executors', async t => {
  assert.equal(new Set(mutants.map(mutant => mutant.name)).size, 5);
  for (const mutant of mutants) {
    await t.test(mutant.name, async subtest => {
      const executor = await loadMutant(mutant);
      const property = fc.asyncProperty(scenarioArb, async scenario => {
        await runScenario(scenario, undefined, { executor });
      });
      // The stock run in e1-properties.test.mjs must pass this same seed list.
      for (const options of PROPERTY_SEEDS.seeds) {
        const result = await fc.check(property, { ...options, endOnFailure: true });
        if (!result.failed) continue;
        const error = result.errorInstance;
        assert.ok(error instanceof assert.AssertionError, `mutant failed outside the invariants: ${error?.stack ?? error}`);
        const [message] = error.message.split('\n');
        assert.match(message, mutant.invariant);
        subtest.diagnostic(`seed ${result.seed}, path ${result.counterexamplePath} — ${message}`);
        return;
      }
      assert.fail(`${mutant.name} survived the fixed seeds`);
    });
  }
});
