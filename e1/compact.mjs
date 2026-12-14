// Ticket 45F1 (.scratch/e1-design/45c-45f-figure-claims-design.md, "Compact evidence"): every result a run read, as
// compact facts for the judge. Deterministic, and nothing is dropped, cited or not: a result that is not a list (a
// check's rows, settings, a refused call's error, text that is not JSON) is kept whole; a list (a result that is an
// array of records, or holds one as `items`) groups its records by their exact categorical fields (status, event,
// code, attempts, method), each group with its count, money summed in integer paise, each time field's range with the
// record at each end, and a row per record holding its identifiers and every field that varies inside the group. A
// page with a cursor or `has_more` says it is partial. The compact data round-trips to the raw result
// (`expandResult`); the text prints every value of it except a record's position on its page, which its times show.
// The judge reads this text by default (ticket 45F2, e1/judge.mjs); scripts/e1-compact.mjs measures what it loses.
import { canonicalJson } from './canonical.mjs';

export const COMPACT_FORMAT = 'compact-1';

// A field's class, from its key's last segment: identifiers name or reach a record, times hold an instant, money is
// summed, free text is shown per record; any other field is categorical and groups records. A field holding a string
// longer than 40 characters is free text whatever its key.
const ID = /(?:^|_)(?:id|sha|email|phone|login|number)$/;
const TIME = /_at$|^date_/;
const PAISE = /^(?:amount|amount_refunded|fee|tax)$|_paise$/;
const RUPEES = /^(?:total|inr)$/;
const TEXT = /^(?:description|title|body|text|message|url|html_url)$/;
const last = path => path.slice(path.lastIndexOf('.') + 1);
function classOf(path, values) {
  const key = last(path);
  if (ID.test(key)) return 'id';
  if (TIME.test(key)) return 'time';
  if (PAISE.test(key) || RUPEES.test(key)) return 'money';
  if (TEXT.test(key) || values.some(v => typeof v === 'string' && v.length > 40)) return 'text';
  return 'category';
}

// A record as [path, value] pairs, nested plain objects flattened (billing.email); arrays and empty objects are values.
const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const flatten = (record, prefix = '') => Object.entries(record).flatMap(([k, v]) =>
  (isPlain(v) && Object.keys(v).length ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]));
function unflatten(pairs) {
  const out = {};
  for (const [path, v] of pairs) {
    const keys = path.split('.');
    let at = out;
    for (const k of keys.slice(0, -1)) at = at[k] ??= {};
    at[keys.at(-1)] = v;
  }
  return out;
}

// Money in integer paise: Razorpay writes paise, WooCommerce's total and a check's inr are rupees.
export const paiseOf = (path, v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  // Paise are whole: a fractional one is not money this file sums, and its cell shows it as written.
  return PAISE.test(last(path)) ? (Number.isInteger(n) ? n : null) : Math.round(n * 100);
};
const rupees = p => `${p < 0 ? '-' : ''}${Math.trunc(Math.abs(p) / 100)}.${String(Math.abs(p) % 100).padStart(2, '0')}`;
// An instant in ms: an epoch in seconds, or a date-time string (one without a zone is read as written, the store's).
export const instantOf = v => {
  if (typeof v === 'number') return v > 1e9 && v < 1e11 ? v * 1000 : null;
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d)?)?/.test(v)) return null;
  const t = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(v) ? v : `${v.replace(' ', 'T')}${v.length > 10 ? '' : 'T00:00:00'}Z`);
  return Number.isNaN(t) ? null : t;
};
const pad = n => String(n).padStart(2, '0');
// An epoch as the store's clock (IST), to the second, marked IST unless its column says so; anything else as written.
const showTime = (v, mark = true) => {
  if (typeof v !== 'number' || instantOf(v) === null) return show(v);
  const d = new Date(v * 1000 + 19800000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${mark ? ' IST' : ''}`;
};
// A value as one table cell: a field the record lacks as -, a string bare unless it would read as something else (a
// number, true, false, null, -, empty) or could break the table (a newline, a pipe), then quoted as JSON.
const show = v => (v === undefined ? '-' : typeof v === 'string' && !/^(?:-?\d+(?:\.\d+)?|true|false|null|-|)$|[\n\r|]/.test(v) ? v : JSON.stringify(v));

// The records of a list result and where they sit, or null when the result is not a list.
function listOf(envelope) {
  const r = isPlain(envelope) ? envelope.result : undefined;
  const records = Array.isArray(r) ? r : isPlain(r) && Array.isArray(r.items) ? r.items : null;
  // A key holding a dot, or __proto__, would not survive flattening: such a list is kept whole.
  const plainKeys = x => !isPlain(x) || Object.entries(x).every(([k, v]) => !k.includes('.') && k !== '__proto__' && plainKeys(v));
  return records && records.every(isPlain) && records.every(plainKeys) ? { records, inItems: !Array.isArray(r) } : null;
}

// One result, compact: { tool, arguments, kind: 'whole', text } or { tool, arguments, kind: 'list', ... }.
export function compactResult({ tool, arguments: args, text }) {
  let envelope;
  try { envelope = JSON.parse(text); } catch { envelope = undefined; }
  const list = listOf(envelope);
  if (!list) return { tool, arguments: args, kind: 'whole', text };
  const { records, inItems } = list;
  const flat = records.map(r => new Map(flatten(r)));
  const paths = [...new Set(flat.flatMap(m => [...m.keys()]))];
  const classes = Object.fromEntries(paths.map(p => [p, classOf(p, flat.filter(m => m.has(p)).map(m => m.get(p)))]));
  const cats = paths.filter(p => classes[p] === 'category'), byKey = new Map();
  flat.forEach((m, at) => {
    const fields = Object.fromEntries(cats.filter(p => m.has(p)).map(p => [p, m.get(p)]));
    const key = canonicalJson(fields);
    if (!byKey.has(key)) byKey.set(key, { fields, members: [] });
    byKey.get(key).members.push({ at, m });
  });
  const groups = [...byKey.values()].map(({ fields, members }) => {
    const own = paths.filter(p => classes[p] !== 'category' && members.some(x => x.m.has(p)));
    // A field the same on every record of a group of two or more is said once; identifiers are always per record.
    const same = Object.fromEntries(own.filter(p => members.length > 1 && classes[p] !== 'id' && members.every(x => x.m.has(p))
      && members.every(x => canonicalJson(x.m.get(p)) === canonicalJson(members[0].m.get(p)))).map(p => [p, members[0].m.get(p)]));
    const columns = own.filter(p => !(p in same));
    const name = paths.find(p => classes[p] === 'id');
    const idOf = x => (name ? show(x.m.get(name)) : `#${x.at + 1}`);
    const money = Object.fromEntries(own.filter(p => classes[p] === 'money').map(p => {
      const vs = members.map(x => ({ x, p: paiseOf(p, x.m.get(p)) })).filter(v => v.p !== null);
      const lo = vs.reduce((a, b) => (b.p < a.p ? b : a), vs[0]), hi = vs.reduce((a, b) => (b.p > a.p ? b : a), vs[0]);
      return [p, { paise: vs.reduce((s, v) => s + v.p, 0), of: vs.length, ...(vs.length && { min: [lo.p, idOf(lo.x)], max: [hi.p, idOf(hi.x)] }) }];
    }));
    const times = Object.fromEntries(own.filter(p => classes[p] === 'time').map(p => {
      const vs = members.map(x => ({ x, v: x.m.get(p), t: instantOf(x.m.get(p)) })).filter(v => v.t !== null);
      if (!vs.length) return [p, null];
      const lo = vs.reduce((a, b) => (b.t < a.t ? b : a)), hi = vs.reduce((a, b) => (b.t > a.t ? b : a));
      return [p, { min: [lo.v, idOf(lo.x)], max: [hi.v, idOf(hi.x)], of: vs.length }];
    }));
    return { count: members.length, fields, same, money, times, columns,
      rows: members.map(x => ({ at: x.at, values: columns.map(p => x.m.get(p)) })) };
  });
  // Everything but the records, so the text and the round trip keep the note, cursor, headers and webhook settings.
  const rest = structuredClone(envelope);
  if (inItems) delete rest.result.items; else delete rest.result;
  const more = (envelope.cursor ?? null) !== null || envelope.has_more === true || envelope.result?.has_more === true;
  return { tool, arguments: args, kind: 'list', inItems, rest, classes, page: { shown: records.length, more }, groups };
}

// The raw result back from its compact form, for the loss report: the same JSON value as the raw text holds.
export function expandResult(entry) {
  if (entry.kind === 'whole') return { tool: entry.tool, arguments: entry.arguments, text: entry.text };
  const records = [];
  for (const g of entry.groups) for (const row of g.rows) {
    records[row.at] = unflatten([...Object.entries(g.fields), ...Object.entries(g.same),
      ...g.columns.map((p, i) => [p, row.values[i]]).filter(([, v]) => v !== undefined)]);
  }
  const envelope = structuredClone(entry.rest);
  if (entry.inItems) envelope.result.items = records; else envelope.result = records;
  return { tool: entry.tool, arguments: entry.arguments, text: JSON.stringify(envelope) };
}

// Whether a result text shows a cited record: its id as a whole word, without the store's `order:`-style prefix; a
// GA4 day also as GA4 writes it (20261109). judge.mjs marks raw results with it too, so both formats mark the same.
export const shows = (text, ref) => {
  const bare = ref.replace(/^(order|issue|deploy|ga4):/, '');
  return [bare, ...(ref.startsWith('ga4:') ? [bare.replaceAll('-', '')] : [])]
    .some(id => new RegExp(`(?<![0-9A-Za-z])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z])`).test(text));
};

// A judge input (judgeInput's shape) compact: each result compacted, its cited marks taken from its raw text.
export function compactInput({ proposal, priced, results }) {
  const cited = [...(proposal.evidence_ids ?? []), ...(proposal.side_findings ?? []).flatMap(s => s.evidence_ids ?? [])];
  return { format: COMPACT_FORMAT, proposal, priced, results: results.map(r => ({ ...compactResult(r), cited: cited.filter(ref => shows(r.text, ref)) })) };
}

// Outside a table (`mark`), a value carries its own unit: an epoch says IST, paise turned to rupees say ₹; in a table
// the column header says so once.
const cell = (entry, p, v, mark = true) => (entry.classes[p] === 'time' ? showTime(v, mark)
  : entry.classes[p] === 'money' && PAISE.test(last(p)) && Number.isInteger(v) ? `${mark ? '₹' : ''}${rupees(v)}` : show(v));
// A value as a table row shows it (`mark`: as a header shows it), for the loss report's text checks.
export const cellText = (entry, p, v, mark = false) => cell(entry, p, v, mark);
const unit = (entry, g, p) => (entry.classes[p] === 'time' && g.rows.some(r => typeof r.values[g.columns.indexOf(p)] === 'number') ? ' (IST)'
  : entry.classes[p] === 'money' && PAISE.test(last(p)) ? ' (₹, from paise)' : '');
// A group: its count and exact fields, the fields the same on all, money sums and time ranges with the record at each
// end, then a row per record (a lone record's values inline). `rows: false` lists only each record's id in their place,
// the ranges-only form the design first named, which the loss report sizes and checks against the witnesses.
function renderGroup(entry, g, n, rows) {
  const head = [`${g.count} record${g.count === 1 ? '' : 's'}`, ...Object.entries(g.fields).map(([p, v]) => `${p} ${show(v)}`),
    ...Object.entries(g.same).map(([p, v]) => `${p} ${cell(entry, p, v)} on all`),
    ...Object.entries(g.money).filter(([p]) => !(p in g.same) && g.count > 1).map(([p, m]) => `${p} sum ₹${rupees(m.paise)} (${m.paise} paise) over ${m.of}`
      + (m.of > 1 ? `, from ₹${rupees(m.min[0])} (${m.min[1]}) to ₹${rupees(m.max[0])} (${m.max[1]})` : '')),
    ...Object.entries(g.times).filter(([p, t]) => t && !(p in g.same) && g.count > 1)
      .map(([p, t]) => `${p} from ${showTime(t.min[0])} (${t.min[1]}) to ${showTime(t.max[0])} (${t.max[1]})${t.of < g.count ? ` on ${t.of}` : ''}`)];
  if (g.count === 1) head.push(...g.columns.map((p, i) => `${p} ${cell(entry, p, g.rows[0].values[i])}`));
  const name = Object.keys(entry.classes).find(p => entry.classes[p] === 'id'), at = g.columns.indexOf(name);
  const table = g.count < 2 || !g.columns.length ? [] : rows ? [`  ${g.columns.map(p => `${p}${unit(entry, g, p)}`).join(' | ')}`,
    ...g.rows.map(r => `  ${r.values.map((v, i) => cell(entry, g.columns[i], v, false)).join(' | ')}`)]
    : at < 0 ? [] : [`  ${name}: ${g.rows.map(r => show(r.values[at])).join(', ')}`];
  return [`(${n}) ${head.join(' · ')}`, ...table].join('\n');
}
export function renderResult(entry, { rows = true } = {}) {
  if (entry.kind === 'whole') return entry.text;
  const n = entry.groups.length;
  return [`LIST, ${entry.page.shown} record${entry.page.shown === 1 ? '' : 's'} on this page in ${n} group${n === 1 ? '' : 's'}`
    + (entry.page.more ? '; partial: more exist past this page' : '; no more pages'),
  `the result without its records: ${canonicalJson(entry.rest)}`, ...entry.groups.map((g, i) => renderGroup(entry, g, i + 1, rows))].join('\n');
}

// The compact input as text, laid out as renderInput lays out raw (e1/judge.mjs), with the proposal's claims listed.
export function renderCompact({ proposal, priced, results }, { rows = true } = {}) {
  return [`PROPOSAL\n${canonicalJson(proposal)}`, `PRICED BY CODE FROM THE PROPOSAL (paise are 1/100 rupee)\n${canonicalJson(priced)}`,
    `CLAIMS\n${Array.isArray(proposal.claims) ? proposal.claims.map(c => canonicalJson(c)).join('\n') : 'none (format v3)'}`,
    `RESULTS THE INVESTIGATION READ, IN ORDER (${results.length}), COMPACTED BY CODE: a result that is not a list is shown whole; a list's records are grouped by their exact categorical fields, each group's header giving its count, the fields the same on all, money sums and time ranges with the record at each end, then one row per record; "partial" means more records exist than the page shows; a record's times, not its row, show its place on the page; no record the run read is left out`,
    ...results.map((r, i) => `[${i + 1}] ${r.tool} ${r.arguments}${r.cited.length ? ` · cited: ${r.cited.join(', ')}` : ''}\n${renderResult(r, { rows })}`)].join('\n\n');
}
