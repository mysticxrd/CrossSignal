// Ticket 10b: wait (section 3 decision 5). It moves the run's case clock 1 to 24 hours forward and answers the new
// "now" and how many records of each kind were created in those hours: after the clock before, up to and including
// the clock after. A wait past the clock's horizon is refused with the hours left, and the clock does not move.
// Deadlines are never given: the agent derives them from created_at and capture_settings. The counts come through
// the backend, as of the new "now", so they count only what exists then.
import { requireThat } from '../../db/benchmark/contracts.mjs';
import { WORLD_VERSION, storeTime } from '../world.mjs';
import { badRequest, defineTool, fail, ist, note, ok } from './core.mjs';

const HOUR = 3600, PAGE = 100;

// Every row of a paged backend list: `fetch(skip)` answers one page of up to PAGE rows.
async function allRows(fetch, rowsOf) {
  const rows = [];
  for (let skip = 0; ; skip += PAGE) {
    const reply = await fetch(skip);
    requireThat(reply.ok, `wait: the backend refused a count: ${reply.error?.description ?? reply.error?.message}`);
    const page = rowsOf(reply.body);
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

// Records created in (before, after], by kind. Razorpay and the inbox filter by created_at themselves; WooCommerce's
// X-WP-Total counts its window; the deploy log and the issue search take no window, so their rows are cut here.
// Webhook deliveries are not counted: a delivery's created_at is its event's, and a delayed one appears later.
export async function newRecords(backend, before, after) {
  const from = before + 1, to = after;
  const window = list => allRows(skip => backend[list]({ from, to, count: PAGE, skip }), body => body.items);
  const inWindow = at => at > before && at <= after;
  const orders = await backend.wcListOrders({ after: storeTime(from), before: storeTime(to), per_page: 1, offset: 0 });
  requireThat(orders.ok, `wait: the backend refused a count: ${orders.error?.message}`);
  // A real WooCommerce sends the header as text.
  const placed = Number(orders.headers['X-WP-Total']);
  requireThat(Number.isInteger(placed) && placed >= 0, `wait: X-WP-Total is not a count: ${orders.headers['X-WP-Total']}`);
  return {
    payments: (await window('fetchAllPayments')).length,
    refunds: (await window('fetchAllRefunds')).length,
    orders: placed,
    deploys: (await allRows(skip => backend.listDeploys({ per_page: PAGE, offset: skip }), body => body)).filter(d => inWindow(d.at)).length,
    plugin_issues: (await allRows(skip => backend.searchIssues({ q: 'is:issue', per_page: PAGE, offset: skip }), body => body.items))
      .filter(i => inWindow(i.created_at)).length,
    messages: (await window('listMessages')).length,
  };
}

export const WAIT_TOOLS = Object.freeze([
  defineTool({
    name: 'wait',
    description: `Move the case clock forward 1 to 24 hours, as if waiting, then answer the new now (unix seconds) and how many payments, refunds, orders, deploys, plugin issues and messages were created in those hours. Records that already existed may have changed too; read them again to see. The case clock ends ${WORLD_VERSION.future_days} days after the case began, and a wait past that is refused with the hours left.`,
    schema: {
      type: 'object', additionalProperties: false, required: ['hours', 'reason'],
      properties: {
        hours: { type: 'integer', minimum: 1, maximum: 24, description: 'Whole hours to move the clock forward.' },
        reason: { type: 'string', description: 'What you are waiting to see, for the run log.' },
      },
    },
    handler: async ({ hours }, { backend, now, clock }) => {
      requireThat(clock !== null, 'wait: the run must pass its case clock');
      const left = Math.floor((clock.horizon - now) / HOUR);
      if (hours > left) {
        return fail(badRequest('hours is past the end of the case clock', 'hours'), left === 0 ? note('wait_end', { now: ist(now) })
          : note('wait_past', { hours, left, now: ist(now), horizon: ist(clock.horizon) }));
      }
      const after = clock.advance(hours * HOUR);
      return ok({ now: after, new_records: await newRecords(backend, now, after) }, note('wait', { hours, now: ist(after), from: ist(now) }));
    },
  }),
]);
