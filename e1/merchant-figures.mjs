// Server only. The working behind a figure code wrote: the report's periods, the rows its filters keep and what they
// add up to; and for a figure code could not write, why. The figure is e1/claims.mjs's and its rounding e1/render.mjs's.
// Nothing here gives a second answer: rows that do not add up to the figure throw, which withholds the evidence.
import { canonicalJson } from './canonical.mjs';
import { rupees } from './render.mjs';
import { ist } from './tools/core.mjs';
import { resolveProposalClaims } from './toolset-v4.mjs';

// The resolver's reasons, which can quote what the model typed, as one word each.
const WHY = [[/^no \w+ call with from /, 'not_read'], [/^results\[\d+\] covers a window after now$/, 'not_started'],
  [/^results\[\d+\] /, 'no_answer'], [/^the report has no prior period$/, 'no_history'], [/^(filters|whole): no row has /, 'no_row']];
export function whyNot(claim, refused) {
  if (!refused) return 'not_defined';
  if (refused.reason.startsWith('zero denominator: ')) return claim.operation === 'share' ? 'zero_whole' : 'zero_before';
  return WHY.find(([re]) => re.test(refused.reason))?.[1] ?? 'not_usable';
}

// The keys a check's rows are grouped by. Any other is named with its value left out.
const KEYS = new Set(['orders', 'woocommerce_status', 'razorpay_status', 'status', 'method', 'authorized_after', 'event']);
const named = pairs => pairs.map(([key, value]) => ({ key, value: KEYS.has(key) && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/.test(value) ? value : null }));
const time = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v) ? v : null;

// { operation, measure, unit, as_of, asked_to, cut_off, has_history, filters, whole, periods, rows, left_out, totals,
// whole_totals }, or null when no row stands behind the figure. `periods` are the ones it uses, and each row's `values`
// and both totals follow their order, written out: ten bare digits of paise read as a phone number, which would withhold
// everything. A period the report does not have is null, never 0.
export function workingOf(claim, resolved, shown) {
  if (!resolved.ok && !['no_history', 'zero_before', 'zero_whole'].includes(whyNot(claim, resolved))) return null;
  // A refusal names no report, so the plain total of the same rows finds the one it read.
  const [{ ok, source }] = resolved.ok ? [resolved]
    : resolveProposalClaims([{ ...claim, period: 'window', operation: 'value', whole: null, precision: 0 }], shown);
  if (!ok) return null;
  const { result: report, as_of } = JSON.parse(shown[Number(/^results\[(\d+)\]/.exec(source)[1])].text);

  const { operation, measure, unit, filters, whole } = claim;
  const uses = operation === 'change' ? ['window', 'week_before'] : [claim.period];
  const keeps = list => row => list.every(({ key, value }) => row[key] === value);
  const valuesOf = row => uses.map(p => !report[p] || !row[p] ? null : measure === 'inr' ? Math.round(row[p].inr * 100) : row[p][measure]);
  const add = list => uses.map((p, i) => !report[p] || list.some(r => r.values[i] === null) ? null : list.reduce((sum, r) => sum + r.values[i], 0));
  const rows = report.rows.filter(keeps(whole ?? filters)).map(row => ({ counted: keeps(filters)(row), values: valuesOf(row),
    group: named(Object.entries(row).filter(([key]) => !['window', 'week_before'].includes(key))) }));
  const totals = add(rows.filter(r => r.counted)), whole_totals = whole && add(rows);
  if (resolved.ok && canonicalJson([...totals, ...(whole_totals ?? [])])
    !== canonicalJson([resolved.current, resolved.baseline, resolved.whole].filter(v => v !== undefined))) throw Error('Changed figure');

  // Counts take the renderer's Indian grouping too, by way of whole rupees.
  const written = list => list && list.map(v => v === null ? null : measure === 'inr' ? rupees(v) : rupees(v * 100, 0).slice(1));
  // A check cuts its window at the moment it runs, and the week before at the same hour.
  const asked_to = ist(claim.source.to), pairs = list => named(list.map(({ key, value }) => [key, value]));
  return { operation, measure, unit, as_of: time(as_of), asked_to, cut_off: asked_to > report.window.to, has_history: Boolean(report.week_before),
    filters: pairs(filters), whole: whole && pairs(whole), periods: uses.map(name => ({ name, from: time(report[name]?.from), to: time(report[name]?.to) })),
    rows: rows.map(r => ({ ...r, values: written(r.values) })), left_out: report.rows.length - rows.length, totals: written(totals), whole_totals: written(whole_totals) };
}
