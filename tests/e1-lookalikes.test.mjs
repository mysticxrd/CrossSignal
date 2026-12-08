import assert from 'node:assert/strict';
import test from 'node:test';
import { CAUSE_KINDS } from '../e1/case.mjs';
import { DEVELOPMENT } from '../e1/development.mjs';
import { LOOKALIKES, notRuledOut, readTools } from '../e1/lookalikes.mjs';
import { TOOLS } from '../e1/tools/index.mjs';

// Ticket 28e: the table of lookalikes and the reads that tell them apart, checked over every cause. Membership comes
// from the development set (2 cases per lookalike member), a source the table does not read.
const READS = TOOLS.map(t => t.name).filter(name => !['price_orders', 'wait', 'propose'].includes(name));
const BY_ID = ['fetch_payment', 'fetch_order_payments', 'wc_get_order'];
const counts = DEVELOPMENT.reduce((m, e) => (e.cause ? m.set(e.cause, (m.get(e.cause) ?? 0) + 1) : m), new Map());
const members = new Set([...counts].filter(([, n]) => n >= 2).map(([cause]) => cause));

test('the table has a row for every cause, and only the lookalike members have lookalikes', () => {
  assert.deepEqual(Object.keys(LOOKALIKES).sort(), [...CAUSE_KINDS].sort());
  assert.ok(members.size > 0);
  for (const cause of CAUSE_KINDS) {
    assert.equal(LOOKALIKES[cause].length > 0, members.has(cause), cause);
    assert.ok(LOOKALIKES[cause].some(p => members.has(p.lookalike)) || !members.has(cause), `${cause} pairs with another member`);
  }
});

test('each pair names another cause or none, reads only real read tools, and reads the same from both sides', () => {
  for (const [cause, pairs] of Object.entries(LOOKALIKES)) {
    assert.equal(new Set(pairs.map(p => p.lookalike)).size, pairs.length, `${cause}: one row per lookalike`);
    for (const p of pairs) {
      assert.ok(p.lookalike !== cause && (p.lookalike === 'none' || CAUSE_KINDS.includes(p.lookalike)), `${cause} → ${p.lookalike}`);
      assert.ok(p.reads.length > 0 && p.reads.every(tool => READS.includes(tool)), `${cause} → ${p.lookalike}: ${p.reads}`);
      assert.ok(p.tells.length > 0);
      // A lookup of one record by id shows only that record, never how a window's records stand.
      assert.ok(!p.reads.some(tool => BY_ID.includes(tool)), `${cause} → ${p.lookalike}: a one-record lookup rules nothing out`);
      if (p.lookalike === 'none') continue;
      const back = LOOKALIKES[p.lookalike].find(q => q.lookalike === cause);
      assert.ok(back, `${p.lookalike} names ${cause} back`);
      assert.deepEqual([[...back.reads].sort(), back.tells], [[...p.reads].sort(), p.tells], `${cause} ↔ ${p.lookalike}`);
    }
  }
});

test('a lookalike is flagged until the run reads any one of the reads that tell it apart', () => {
  for (const cause of CAUSE_KINDS) {
    assert.deepEqual(notRuledOut(cause, new Set(READS)), [], `${cause}: every read rules every lookalike out`);
    assert.deepEqual(notRuledOut(cause, new Set()).map(p => p.lookalike), LOOKALIKES[cause].map(p => p.lookalike), `${cause}: no read`);
    for (const pair of LOOKALIKES[cause]) {
      const without = new Set(READS.filter(tool => !pair.reads.includes(tool)));
      assert.ok(notRuledOut(cause, without).includes(pair), `${cause} → ${pair.lookalike} without its reads`);
      for (const tool of pair.reads) {
        assert.ok(!notRuledOut(cause, new Set([...without, tool])).includes(pair), `${cause} → ${pair.lookalike} after ${tool}`);
      }
    }
  }
  for (const cause of ['none', 'other']) assert.deepEqual(notRuledOut(cause, new Set()), []);
});

test('a read is a call shown with a result; a refused, unshown or failed call is not', () => {
  const lines = [];
  const call = (tool, outcome) => {
    const seq = lines.length + 1;
    lines.push({ type: 'call_intent', seq, tool }, { type: 'call_outcome', seq: seq + 1, intent: seq, ...outcome });
  };
  call('payment_outcomes', { shown: true, result: JSON.stringify({ result: { rows: [] } }) });
  call('compare_records', { shown: true, result: JSON.stringify({ error: 'past the call cap' }) });
  call('webhook_deliveries', { shown: false, result: JSON.stringify({ result: {} }) });
  call('wc_system_status', { shown: true, outcome: 'harness_error' });
  assert.deepEqual([...readTools(lines)], ['payment_outcomes']);
});
