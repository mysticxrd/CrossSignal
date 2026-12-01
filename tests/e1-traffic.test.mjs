import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadDaily } from '../db/benchmark/ga4-daily.mjs';
import { openAnalytics } from '../e1/analytics.mjs';
import { answerKey } from '../e1/answer-key.mjs';
import { buildCase } from '../e1/case.mjs';
import { WORLD_VERSION, backgroundMessages } from '../e1/world.mjs';
import { keysPath } from '../scripts/run-e1-world-report.mjs';

// The development traffic-drop case, as committed; tests/e1-answer-keys.test.mjs proves it is its draw, passes the
// counterfactual check and recomputes its key, so this file reads what the drop did. Every figure is computed from
// the records, so a world bump that redraws the case leaves the test standing.
const rows = loadDaily();
const cases = JSON.parse(readFileSync(keysPath, 'utf8')).cases.filter(c => c.key.cause === 'traffic_drop');
const c = WORLD_VERSION.causes.traffic_drop;
const DAY = 86400;
const caseOf = ({ seed, cause, decoy }, over = {}) => buildCase({ seed, cause, decoy, rows, ...over });
// What an order is apart from its ids, which follow its place in the store's numbering.
const shape = o => ({ created_at: o.created_at, total_paise: o.total_paise, method: o.payment.method, status: o.status, paid_at: o.paid_at,
  payment: { status: o.payment.status, created_at: o.payment.created_at, captured_at: o.payment.captured_at, failed_at: o.payment.failed_at, error: o.payment.error } });

test('the drop takes a share of the checkouts from its start, and every order it leaves is paid or failed as before', () => {
  assert.equal(cases.length, 1);
  for (const { id, spec } of cases) {
    const kase = caseOf(spec), plain = caseOf(spec, { cause: null });
    const { starts_at, drop_pct, affected_orders } = kase.injection.cause;
    assert.ok(drop_pct >= c.drop_pct[0] && drop_pct <= c.drop_pct[1], id);
    assert.deepEqual(affected_orders, [], `${id}: a lost checkout is never an order`);
    // Before the start the store is the baseline's, ids and all; woo ids still run without a gap after it.
    const before = plain.orders.filter(o => o.created_at < starts_at);
    assert.deepEqual(kase.orders.slice(0, before.length), before, id);
    assert.deepEqual(kase.orders.map(o => o.woo_id), kase.orders.map((_, i) => WORLD_VERSION.first_order_id + i), id);
    // After it, each order left is one of the baseline's, in the same order, with the same outcome.
    const after = plain.orders.slice(before.length).map(shape), left = kase.orders.slice(before.length).map(shape);
    let j = 0;
    for (const o of left) {
      while (j < after.length && JSON.stringify(after[j]) !== JSON.stringify(o)) j++;
      assert.ok(j++ < after.length, `${id}: order at ${o.created_at} is the baseline's`);
    }
    // About drop_pct of them are gone, give or take the spread of a few hundred draws.
    const lost = 100 * (1 - left.length / after.length);
    assert.ok(Math.abs(lost - drop_pct) < 5, `${id}: ${lost.toFixed(1)}% lost, drawn ${drop_pct}%`);
  }
});

test('GA4 sessions fall by the drawn share from the start, where orders do', () => {
  for (const { id, spec, key } of cases) {
    const kase = caseOf(spec), plain = caseOf(spec, { cause: null });
    const { starts_at, drop_pct } = kase.injection.cause, ga4 = openAnalytics(kase), was = openAnalytics(plain);
    const on = (analytics, date, now) => analytics.daily({ start_date: date, end_date: date }, now).body[0];
    // GA4's own counts are kept; the cut is the simulator's, as of the case clock.
    assert.deepEqual(kase.days, plain.days, id);
    for (const day of kase.days) {
      const end = day.start + DAY - 1, cut = on(ga4, day.date, end), base = on(was, day.date, end);
      if (day.start + DAY <= starts_at) assert.deepEqual(cut, base, `${id} ${day.date}`);
      else if (day.start >= starts_at) assert.equal(cut.sessions, Math.max(Math.floor(day.funnel.sessions * (1 - drop_pct / 100)), cut.purchases), `${id} ${day.date}`);
      else {
        // The start day: before the start nothing is lost yet, so nothing after "now" leaks into the count.
        const start = kase.days.find(d => d.start <= starts_at && starts_at < d.start + DAY);
        assert.equal(day, start);
        assert.equal(on(ga4, day.date, starts_at - 1).sessions, on(was, day.date, starts_at - 1).sessions, `${id}: before the start`);
        assert.ok(cut.sessions <= base.sessions && cut.sessions >= Math.floor(base.sessions * (1 - drop_pct / 100)), `${id} ${day.date}: cut in part`);
      }
    }
    // As GA4 serves it at "now": the dip's last day has fewer sessions and fewer purchases than the baseline's.
    const today = kase.days.find(d => d.start <= key.now - 1 && key.now - 1 < d.start + DAY).date, q = { start_date: today, end_date: today };
    const [cut, before] = [ga4, was].map(a => a.daily(q, key.now).body[0]);
    assert.ok(cut.sessions < before.sessions && cut.purchases < before.purchases, `${id}: ${JSON.stringify({ cut, before })}`);
  }
});

test("the drop's key makes no change and names only GA4 days the drop has cut by now", () => {
  for (const { id, spec, key } of cases) {
    const kase = caseOf(spec), start = kase.injection.cause.starts_at;
    assert.deepEqual([key.effects, key.affected_orders, key.recoverable_paise, key.deadline], [[], [], 0, null], id);
    assert.throws(() => answerKey(kase, { case_id: id, now: start - 1 }), /decisive-evidence group with no record/);
    const days = new Map(kase.days.map(d => [`ga4:${d.date}`, d]));
    const refs = key.decisive_evidence.flatMap(g => g.any_of);
    assert.ok(refs.length > 0 && refs.every(r => days.get(r).start + DAY > start && days.get(r).start < key.now), id);
    // No affected order, so no customer of the drop writes: the case's messages are the background's alone.
    assert.deepEqual(kase.messages, backgroundMessages(kase.version, kase.seed, kase.days, kase.orders), id);
  }
});
