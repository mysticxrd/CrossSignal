// Ticket 22a (section 6 decision 4, as section 8 decision 8 amends it): the watch, the stamp's fixed tier. After the
// verifier, the run's case clock moves to 48 h past the watch's start, the clock after execution or, for a wait, its
// recheck_at, and code compares store revenue in each of the two 24 h windows with the same hours of up to 3 earlier
// weeks whose window misses the sale week. Store revenue is the dip's own measure (e1/trigger.mjs): the orders the
// store shows as Processing, counted at the hour they were paid, so a mark-paid's recovered orders count in window 1.
//
// Like the verifier, the watch reads only the raw backend interface (wcListOrders): never the answer key, the
// executor, pricing or the simulator's internals (tests/e1-watch.test.mjs walks its imports). The sale-week calendar
// is the merchant's own data, handed in. In an eval run no wall time passes, so the watch ends before the run log
// closes: its two windows are `watch_window` events and its verdict is the stamp's fixed. In the demo (ticket 27) the
// clock moves by hand and the watch ends after the run closed; its result is then the session log's `watch_stamp`.
const DAY = 86400, WEEK = 7 * DAY;
export const WATCH = Object.freeze({ windows: 2, weeks: 3, min_weeks: 2, resolved_below_pct: 10, reopened_below_pct: 25 });
// Site-time bounds wide enough for every order, as the verifier reads them.
const EVERY = { after: '2000-01-01T00:00:00', before: '2099-12-31T23:59:59' };

// Every order the backend shows now, or null when it refuses a page.
async function allOrders(backend) {
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const page = await backend.wcListOrders({ ...EVERY, per_page: 100, offset });
    if (!page.ok) return null;
    rows.push(...page.body);
    if (page.body.length < 100) return rows;
  }
}

const paidIn = (orders, from, to) => orders.reduce((sum, o) => sum + (Number.isInteger(o.paid_at) && o.paid_at >= from && o.paid_at < to ? o.total_paise : 0), 0);
// The store's first order (Infinity with none, so no week counts); a loop, since a spread of a large store overflows.
export const firstOrderAt = orders => orders.reduce((min, o) => Math.min(min, o.created_at), Infinity);
const inSale = (calendar, from, to) => calendar.some(c => c.kind === 'sale' && from < c.ends_at && to > c.starts_at);

// One window's figures: its revenue and the earlier weeks its baseline averages. A week counts when its window misses
// the sale week and starts at or after the store's first order (before it the store has no history, not a zero);
// the latest WATCH.weeks such weeks are taken, and the weeks passed over for the sale are listed.
export function windowFigures(orders, { window, from, to }, calendar, first = firstOrderAt(orders)) {
  const weeks = [], skipped = [];
  for (let at = from - WEEK; at >= first && weeks.length < WATCH.weeks; at -= WEEK) {
    if (inSale(calendar, at, at + (to - from))) skipped.push(at);
    else weeks.push({ from: at, revenue_paise: paidIn(orders, at, at + (to - from)) });
  }
  const total = weeks.reduce((sum, w) => sum + w.revenue_paise, 0);
  return { window, from, to, revenue_paise: paidIn(orders, from, to), sale_week: inSale(calendar, from, to),
    baseline_paise: weeks.length ? Math.round(total / weeks.length) : null, weeks, skipped };
}

// Where `w`'s revenue stands against (100 - pct)% of its baseline, in whole paise (revenue x n x 100 against the
// weeks' total x (100 - pct)), so no rounded average decides it: above 0 is above that line, 0 on it.
const against = (w, pct) => w.revenue_paise * w.weeks.length * 100 - w.weeks.reduce((s, x) => s + x.revenue_paise, 0) * (100 - pct);

// The fixed tier and its reason, from the windows alone, so a view or a table derives the same from the run log.
// Uncertain when a window runs past the case's horizon, touches the sale week (a sale can hide a broken fix) or has
// fewer than WATCH.min_weeks clean weeks; resolved when neither window is more than 10% below its baseline (above it
// is no trouble: recovered orders land in window 1); reopened when window 2 is 25% or more below; else uncertain.
export function watchVerdict(windows) {
  if (windows.some(w => w.past_horizon)) return { fixed: 'uncertain', reason: 'insufficient_future' };
  if (windows.some(w => w.sale_week)) return { fixed: 'uncertain', reason: 'sale_week' };
  if (windows.some(w => w.weeks.length < WATCH.min_weeks)) return { fixed: 'uncertain', reason: 'no_clean_baseline' };
  if (windows.every(w => against(w, WATCH.resolved_below_pct) >= 0)) return { fixed: 'resolved', reason: null };
  if (against(windows.at(-1), WATCH.reopened_below_pct) <= 0) return { fixed: 'reopened', reason: null };
  return { fixed: 'uncertain', reason: 'between_thresholds' };
}

// Watches the run whose log holds `events`, on `backend`, moving `clock` (openCaseClock) forward. Returns the
// windows (the `watch_window` events), the fixed tier and its reason; a refused order read gives
// fixed `not_run(unreadable)` with no windows. Windows past the clock's horizon are not read: the case has no days there.
export async function watchResult({ backend, clock, events, calendar }) {
  const proposal = events.findLast(e => e.type === 'proposal');
  const start = proposal?.arguments.recheck_at ?? clock.now();
  const spans = Array.from({ length: WATCH.windows }, (_, i) => ({ window: i + 1, from: start + i * DAY, to: start + (i + 1) * DAY }));
  if (spans.at(-1).to > clock.horizon) {
    const windows = spans.map(s => ({ ...s, past_horizon: true }));
    return { start, windows, ...watchVerdict(windows) };
  }
  clock.advance(spans.at(-1).to - clock.now());
  const orders = await allOrders(backend);
  if (!orders) return { start, windows: [], fixed: 'not_run(unreadable)', reason: 'unreadable' };
  const first = firstOrderAt(orders), windows = spans.map(s => windowFigures(orders, s, calendar, first));
  return { start, windows, ...watchVerdict(windows) };
}
