// Ticket 45C (.scratch/e1-design/45c-45f-figure-claims-design.md): a figure claim names where its number comes from,
// never the number. Code resolves it against the results shown in the same run: a check result the run read, rows
// its filters select, one period or a change against the same report's week before, or a share of a wider selection.
// No answer key, no unread record, no refetch. A claim the records cannot answer gets a reason, never a value.
//
// Owner's decision A (2026-12-12): code owns factual phrases. 45D renders resolved claims into the summary; this
// module only resolves. It reads results as the judge's input holds them: { tool, arguments, text }.
import { canonicalJson } from './canonical.mjs';

// What each check counts. A count claim names that unit, so orders read from a payments report are refused; money is
// always rupees, summed in integer paise.
export const UNITS = Object.freeze({ store_revenue: 'orders', compare_records: 'orders', payment_outcomes: 'payments',
  late_authorizations: 'payments', webhook_delivery_stats: 'deliveries' });
// Measures a sum across rows means something for: counts and money. Medians and maxima of minutes never add up.
const MONEY = new Set(['inr']);
export const MEASURES = Object.freeze(['count', 'inr', 'deliveries', 'delivered_first_try', 'delivered_after_retries', 'not_delivered']);
const SUMMABLE = new Set(MEASURES);
export const OPERATIONS = Object.freeze(['value', 'change', 'share']);
export const PERIODS = Object.freeze(['window', 'week_before']);
const CLAIM_KEYS = ['id', 'measure', 'unit', 'source', 'filters', 'period', 'operation', 'whole', 'precision'];

const refused = (id, reason) => ({ id: typeof id === 'string' ? id : null, ok: false, reason });
const isPlain = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// The shape alone, before any result is read: the first problem, or null.
export function claimShapeError(claim) {
  if (!isPlain(claim)) return 'a claim is an object';
  // A value from the model never counts as proof, so a claim cannot carry one.
  const extra = Object.keys(claim).find(k => !CLAIM_KEYS.includes(k));
  if (extra) return `unknown field ${extra}${['value', 'number', 'amount', 'result'].includes(extra) ? ': a claim names its source, never its value' : ''}`;
  const missing = CLAIM_KEYS.find(k => !Object.hasOwn(claim, k));
  if (missing) return `missing field ${missing}`;
  const { id, measure, unit, source, filters, period, operation, whole, precision } = claim;
  if (typeof id !== 'string' || !/^c[1-9]\d?$/.test(id)) return 'id is c1 to c99';
  if (!isPlain(source) || typeof source.tool !== 'string' || !Number.isSafeInteger(source.from) || !Number.isSafeInteger(source.to)
    || Object.keys(source).length !== 3) return 'source is { tool, from, to }, as the call was made';
  if (!Object.hasOwn(UNITS, source.tool)) return `${source.tool} is not a check report; only ${Object.keys(UNITS).join(', ')} give figures`;
  if (!SUMMABLE.has(measure)) return `measure ${measure} cannot be summed across rows`;
  const expected = MONEY.has(measure) ? 'rupees' : UNITS[source.tool];
  if (unit !== expected) return `unit ${unit} does not fit ${measure} of ${source.tool}, which is in ${expected}`;
  for (const [name, f] of [['filters', filters], ...(whole === null ? [] : [['whole', whole]])]) {
    if (!isPlain(f) || Object.values(f).some(v => typeof v !== 'string')) return `${name} maps a row key to one value`;
  }
  // store_revenue counts each order twice, once as placed and once as paid: a sum across both is no measure at all.
  if (source.tool === 'store_revenue' && !['placed', 'paid'].includes(filters.orders)) return 'store_revenue needs orders = placed or paid: the two are separate measures';
  if (source.tool === 'store_revenue' && whole && whole.orders !== filters.orders) return 'a store_revenue share keeps its whole to the same orders, placed or paid';
  if (!PERIODS.includes(period)) return 'period is window or week_before';
  if (!OPERATIONS.includes(operation)) return `operation is one of ${OPERATIONS.join(', ')}`;
  if (operation === 'change' && period !== 'window') return 'a change compares the window against its week before, so its period is window';
  if ((operation === 'share') !== (whole !== null)) return 'whole is given for a share and only for a share';
  // A share's part lies inside its whole: every filter of the whole holds on the part.
  if (whole && Object.entries(whole).some(([k, v]) => filters[k] !== v)) return 'a share\'s filters include every filter of its whole';
  // A part equal to its whole is always 100%. A share divides one measure by itself over wider rows; a share across
  // measures (first-try deliveries of all deliveries) is not expressible here.
  if (whole && Object.keys(whole).length === Object.keys(filters).length) return 'a share\'s part is narrower than its whole';
  if (!Number.isInteger(precision) || precision < 0 || precision > 2) return 'precision is 0, 1 or 2 decimals';
  if (operation === 'value' && !MONEY.has(measure) && precision !== 0) return 'a count has precision 0';
  return null;
}

const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };

// The latest result of the claim's call this run read that holds rows, else the latest of that call at all, with its
// index, or null. Arguments are compared as values, so key order and spacing do not matter; a window the model never
// asked for is not there to cite, and a later failed call of the same window does not hide an earlier read.
function sourceOf(results, { tool, from, to }) {
  let latest = null;
  for (let i = results.length - 1; i >= 0; i--) {
    const r = results[i];
    if (r.tool !== tool) continue;
    const args = typeof r.arguments === 'string' ? parse(r.arguments) : r.arguments;
    if (canonicalJson(args) !== canonicalJson({ from, to })) continue;
    latest ??= { index: i, result: r };
    if (Array.isArray(parse(r.text)?.result?.rows)) return { index: i, result: r };
  }
  return latest;
}

// Rows the filters select, or a reason. A key no row holds, or a value no row holds for it, is refused: tally rows
// exist for every group present in either period, so an unseen value is a guess, not a zero.
function select(rows, filters, name) {
  for (const [k, v] of Object.entries(filters)) {
    if (!rows.some(r => Object.hasOwn(r, k) && !PERIODS.includes(k))) return { reason: `${name}: no row has the key ${k}` };
    if (!rows.some(r => r[k] === v)) return { reason: `${name}: no row has ${k} = ${v}` };
  }
  return { rows: rows.filter(r => Object.entries(filters).every(([k, v]) => r[k] === v)) };
}

// One measure over rows in one period, in integer paise for money; NaN with a reason when the period is absent.
function sum(rows, measure, period) {
  let total = 0;
  for (const r of rows) {
    const p = r[period];
    if (p === null || p === undefined) return { reason: `the report has no ${period === 'week_before' ? 'prior period' : 'window'}` };
    if (!Number.isFinite(p[measure])) return { reason: `the rows have no ${measure}` };
    total += MONEY.has(measure) ? Math.round(p[measure] * 100) : p[measure];
  }
  return { total };
}

const describe = filters => Object.entries(filters).map(([k, v]) => `${k}=${v}`).join(', ') || 'all rows';

// Resolve one claim: { id, ok: true, source, bounds, measure, unit, operation, current, baseline?, whole?, percent?,
// calculation } or { id, ok: false, reason }. Money comes back in paise (`current`, `baseline`, `whole`).
export function resolveClaim(claim, results) {
  const shape = claimShapeError(claim);
  if (shape) return refused(claim?.id, shape);
  const { id, measure, unit, source, filters, period, operation, whole, precision } = claim;
  const found = sourceOf(results, source);
  if (!found) return refused(id, `no ${source.tool} call with from ${source.from} and to ${source.to} was read in this run`);
  const envelope = parse(found.result.text);
  if (envelope === undefined) return refused(id, `results[${found.index}] is not a report`);
  const report = envelope?.result;
  if (!Array.isArray(report?.rows)) return refused(id, `results[${found.index}] ${source.tool} holds no rows${envelope?.error ? ': the call failed' : ''}`);
  // A window starting after now answers empty rows (checks.mjs window_future): nothing in it has happened, which is
  // no zero. IST stamps in one format compare as strings.
  if (envelope.as_of && report.window?.from > envelope.as_of) return refused(id, `results[${found.index}] covers a window after now`);
  const ref = `results[${found.index}] ${source.tool}`;
  // The report states whether each period exists. Check it here, not row by row: with no rows, an absent prior period
  // would otherwise sum to a verified zero.
  for (const p of operation === 'change' ? ['window', 'week_before'] : [period]) {
    if (!report[p]) return refused(id, `the report has no ${p === 'week_before' ? 'prior period' : 'window'}`);
  }
  const picked = select(report.rows, filters, 'filters');
  if (picked.reason) return refused(id, picked.reason);
  const current = sum(picked.rows, measure, period);
  if (current.reason) return refused(id, current.reason);
  const bounds = report[period] ?? null;
  const label = `${period}.${measure} of ${describe(filters)}`;
  const base = { id, ok: true, source: ref, bounds, measure, unit, operation, precision, current: current.total };
  if (operation === 'value') return { ...base, calculation: `${label} = ${current.total}${MONEY.has(measure) ? ' paise' : ''}` };
  if (operation === 'change') {
    const prior = sum(picked.rows, measure, 'week_before');
    if (prior.reason) return refused(id, prior.reason);
    if (prior.total === 0) return refused(id, `zero denominator: week_before.${measure} of ${describe(filters)} is 0`);
    return { ...base, baseline: prior.total, baseline_bounds: report.week_before,
      percent: (current.total - prior.total) * 100 / prior.total,
      calculation: `change % = (window − week_before) / week_before; ${label} = ${current.total}, week_before.${measure} = ${prior.total}` };
  }
  const widened = select(report.rows, whole, 'whole');
  if (widened.reason) return refused(id, widened.reason);
  const all = sum(widened.rows, measure, period);
  if (all.reason) return refused(id, all.reason);
  if (all.total === 0) return refused(id, `zero denominator: ${period}.${measure} of ${describe(whole)} is 0`);
  return { ...base, whole: all.total, percent: current.total * 100 / all.total,
    calculation: `share % = 100 × part / whole; ${label} = ${current.total}, ${period}.${measure} of ${describe(whole)} = ${all.total}` };
}

// Every claim of a proposal, in order; [] for a proposal with none (every v3 proposal). Ids are unique: a repeated id
// is refused at its second well-formed use, so a malformed claim never blocks the id for a good one.
export function resolveClaims(claims, results) {
  if (!Array.isArray(claims)) return [];
  const seen = new Set();
  return claims.map(c => {
    if (claimShapeError(c)) return resolveClaim(c, results);
    if (seen.has(c.id)) return refused(c.id, `id ${c.id} is used twice`);
    seen.add(c.id);
    return resolveClaim(c, results);
  });
}
