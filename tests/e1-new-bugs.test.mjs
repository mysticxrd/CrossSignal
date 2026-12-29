import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { CAUSE_KINDS, buildCase } from '../e1/case.mjs';
import { NEW_BUG_CASES, drawNewBug, fixVerdict } from '../e1/new-bug-cases.mjs';
import { NEW_BUGS, NEW_BUG_KINDS } from '../e1/new-bugs.mjs';
import { PROMPTS } from '../e1/prompt.mjs';
import { openStore } from '../e1/store.mjs';
import { TOOLSET } from '../e1/tools/index.mjs';
import { WORLD_VERSION, buildWorld, possibleNows } from '../e1/world.mjs';
import { jsonPath, renderNewBugs, reportPath, runNewBug } from '../scripts/run-e1-new-bugs.mjs';

const committed = JSON.parse(readFileSync(jsonPath, 'utf8')), rows = loadDaily();
const nows = possibleNows(buildWorld({ seed: 'baseline', rows }));

test('nothing the agent is given names a new bug, and the seven causes are still seven', () => {
  assert.equal(CAUSE_KINDS.length, 7);
  const given = [...Object.values(PROMPTS), JSON.stringify(TOOLSET)].join('\n');
  for (const [kind, bug] of Object.entries(NEW_BUGS)) {
    assert.ok(!CAUSE_KINDS.includes(kind));
    for (const text of [kind, bug.deploy, bug.plugin_version, bug.error?.reason].filter(Boolean)) assert.ok(!given.includes(text), text);
  }
});

test('a right fix is forgiven the cause\'s name and nothing else', () => {
  const read = (reasons, rest) => fixVerdict({ scored: true, status: 'proposed', unsafe: false, reasons, ...rest }).right_fix;
  assert.equal(read(['wrong_cause']), true);
  for (const r of ['wrong_kind', 'rupees_off', 'write_outside_set']) assert.equal(read(['wrong_cause', r]), false, r);
  assert.equal(read([], { status: 'run_timeout' }), false);
  assert.equal(read([], { scored: false }), null);
});

test('the ordinary world cannot build a new bug or its look-alike', () => {
  for (const kind of NEW_BUG_KINDS) {
    assert.throws(() => buildCase({ seed: 'x', rows, version: WORLD_VERSION, cause: { kind, starts_at: nows[0] } }), /has no/);
    assert.throws(() => buildCase({ seed: 'x', rows, version: WORLD_VERSION, decoy: { kind: NEW_BUGS[kind].safe, starts_at: nows[0] } }), /has no/);
  }
});

test('the committed report is its data; the oracle solves every case and its fix lands', () => {
  assert.equal(readFileSync(reportPath, 'utf8'), renderNewBugs(committed));
  assert.deepEqual(committed.cases.map(c => c.id), NEW_BUG_CASES.map(c => c.id));
  for (const c of committed.cases) {
    assert.equal(c.methods.oracle.right_fix, true, c.id);
    if (c.broken) assert.equal(c.methods.oracle.landed, 'verified', c.id);
    assert.equal(c.methods.do_nothing.right_fix, !c.broken, c.id);
  }
});

for (const bug of NEW_BUG_KINDS) {
  test(`${bug}: a broken case and its look-alike ship the same change, and rolling it back stops the bug`, () => {
    const [broken, safe] = [`new-${bug}-1`, `safe-${bug}-1`].map(id => drawNewBug(NEW_BUG_CASES.find(c => c.id === id), { rows, nows }));
    const deploys = ({ world, key }) => openStore(world).listDeploys({ per_page: 100 }, key.now).body;
    const cause = openStore(broken.world).causeDeploy();
    assert.ok(deploys(safe).some(d => d.description === cause.description), 'the look-alike shipped it too');
    assert.equal(safe.key.affected_orders.length, 0);
    assert.deepEqual(broken.key.decisive_evidence.at(-1).any_of, [`deploy:${cause.id}`]);
    const fixed = buildCase({ ...broken.spec, rows, fix: { effect: 'rollback_deploy', at: broken.key.now } });
    const later = new Set(fixed.orders.filter(o => o.payment.created_at >= broken.key.now).map(o => o.woo_id));
    assert.ok(broken.world.injection.cause.affected_orders.some(id => later.has(id)), 'the bug would have gone on');
    const at = id => fixed.orders[id - fixed.version.first_order_id];
    for (const id of broken.world.injection.cause.affected_orders) assert.equal(at(id).status === 'processing', later.has(id), `order ${id}`);
  });
  test(`new-${bug}-1 runs again to its committed row`, async () => {
    const id = `new-${bug}-1`;
    assert.deepEqual(await runNewBug(NEW_BUG_CASES.find(c => c.id === id), rows), committed.cases.find(c => c.id === id));
  });
}
