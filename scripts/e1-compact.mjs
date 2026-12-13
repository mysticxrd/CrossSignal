// Ticket 45F1: what compact evidence (e1/compact.mjs) loses on the judge's dev controls, offline; nothing is sent.
//   node scripts/e1-compact.mjs [--check]
// writes reports/e1/compact-evidence.md (`--check` compares instead). The design's proof bars, all on the 130 dev
// controls: every result index and every identifier raw shows is in the compact text; the compact data expands back
// to the raw result; a fixed set of code queries (counts by status, event, method, code and attempts, paise sums and
// time min-max by status) answers the same from raw records as from the compact group headers alone; the 45B figure
// checker gives every figure the same outcome on both; and every hand-labelled contradiction witness
// (e1/judge-controls/witnesses.json) holds on raw and survives in compact. Sizes are reported, with no bar, for the
// compact text and for the ranges-only form (ids instead of rows), beside the witnesses that form would lose.
import { isDeepStrictEqual } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cellText, compactInput, expandResult, instantOf, paiseOf, renderCompact, renderResult } from '../e1/compact.mjs';
import { unsupportedFigures } from '../e1/figures.mjs';
import { loadControlsV2, readJson } from '../e1/judge-controls/load.mjs';
import { renderInput } from '../e1/judge.mjs';

export const reportPath = new URL('../reports/e1/compact-evidence.md', import.meta.url);

// The fixed queries' fields, named here and not taken from the compactor, so a field it misfiles is caught.
const COUNTED = ['status', 'event', 'method', 'response_code', 'attempts', 'payment_method'];
const MONEY = ['amount', 'amount_refunded', 'total'];
const TIMES = ['created_at', 'last_attempt_at', 'date_created', 'date_paid'];
const recordsOf = envelope => (Array.isArray(envelope.result) ? envelope.result : envelope.result.items);
const add = (out, k, by) => { out[k] = (out[k] ?? 0) + by; };
const widen = (out, k, t) => { const [lo, hi] = out[k] ?? [t, t]; out[k] = [Math.min(lo, t), Math.max(hi, t)]; };

// The queries on a list result's raw records.
export function rawQueries(records) {
  const out = {};
  for (const r of records) {
    const s = `status=${r.status}`;
    for (const f of COUNTED) if (f in r) add(out, `count ${f}=${r[f]}`, 1);
    if ('attempts' in r) add(out, `count event=${r.event} ${s} attempts=${r.attempts}`, 1);
    for (const f of MONEY) if (paiseOf(f, r[f]) !== null) add(out, `paise ${f} ${s}`, paiseOf(f, r[f]));
    for (const f of TIMES) if (instantOf(r[f]) !== null) widen(out, `time ${f} ${s}`, instantOf(r[f]));
  }
  return out;
}
// The same queries from the compact groups' headers alone: their exact fields, counts, money sums and time ranges.
export function compactQueries(entry) {
  const out = {};
  for (const g of entry.groups) {
    const s = `status=${g.fields.status}`;
    for (const f of COUNTED) if (f in g.fields) add(out, `count ${f}=${g.fields[f]}`, g.count);
    if ('attempts' in g.fields) add(out, `count event=${g.fields.event} ${s} attempts=${g.fields.attempts}`, g.count);
    for (const f of MONEY) if (g.money[f]?.of) add(out, `paise ${f} ${s}`, g.money[f].paise);
    for (const f of TIMES) if (g.times[f]) { widen(out, `time ${f} ${s}`, instantOf(g.times[f].min[0])); widen(out, `time ${f} ${s}`, instantOf(g.times[f].max[0])); }
  }
  return out;
}

// Every identifier a raw result shows (a value under an id-like key, at any depth), as the compact text writes it.
const ID_KEY = /(?:^|_)(?:id|sha|email|phone|login|number)$/;
const identifiers = (x, key = null) => (Array.isArray(x) ? x.flatMap(y => identifiers(y, key))
  : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, y]) => identifiers(y, k))
    : key && ID_KEY.test(key) && x !== null && x !== '' ? [String(x)] : []);

const get = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
const matches = (o, m) => Object.entries(m).every(([k, v]) => o?.[k] === v);
// A value as a whole token of the text, never inside a longer number, id or address (6 is not in 60 or 11702.60).
const escape = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const hasToken = (text, v) => new RegExp(`(?<![A-Za-z0-9_.@-])${escape(v)}(?![A-Za-z0-9_@-]|\\.\\w)`).test(text);
const NONE = Object.freeze({ raw: false, compact: false, rangesOnly: false });

// One witness fact on a raw result, then on its compact entry: { raw, compact, rangesOnly } (each true when it holds).
// In compact a value must be where a reader finds it: in its group's header line or in its record's own row.
export function checkFact(fact, raw, entry) {
  let envelope;
  try { envelope = JSON.parse(raw.text); } catch { return NONE; }
  if (fact.row || fact.absent) {
    const ok = e => Array.isArray(e?.result?.rows) && (fact.row ? e.result.rows.some(r => matches(r, fact.row) && get(r, fact.path) === fact.value)
      : !e.result.rows.some(r => matches(r, fact.absent)));
    // A check result is kept whole: its text, and so its rows, are the raw ones.
    return { raw: ok(envelope), compact: entry.kind === 'whole' && ok(JSON.parse(entry.text)), rangesOnly: true };
  }
  if (fact.rest) {
    const kept = entry.kind === 'whole' ? get(JSON.parse(entry.text), fact.rest) : get(entry.rest, fact.rest);
    return { raw: get(envelope, fact.rest) === fact.value, compact: kept === fact.value, rangesOnly: kept === fact.value };
  }
  const records = Array.isArray(envelope?.result) ? envelope.result : envelope?.result?.items;
  if (!Array.isArray(records) || entry.kind !== 'list') return NONE;
  const lines = renderResult(entry).split('\n');
  const header = g => lines.find(l => l.startsWith(`(${entry.groups.indexOf(g) + 1}) `)).split(' · ');
  const inHeader = (g, p, v) => [`${p} ${cellText(entry, p, v, true)}`, `${p} ${cellText(entry, p, v, true)} on all`]
    .some(t => header(g).includes(t)) && (p in g.fields || p in g.same || g.count === 1);
  if (fact.where) {
    const raw_ = records.filter(r => matches(r, fact.where)), groups = entry.groups.filter(g => matches(g.fields, fact.where));
    // A group fact must be in the group headers, read at a glance, never pieced together from rows.
    const compact = groups.length > 0 && groups.reduce((n, g) => n + g.count, 0) === fact.count
      && groups.every(g => Object.entries(fact.all).every(([p, v]) => inHeader(g, p, v)));
    return { raw: raw_.length === fact.count && raw_.every(r => matches(r, fact.all)), compact, rangesOnly: compact };
  }
  const [[key, id]] = Object.entries(fact.record), rawRecord = records.find(r => r[key] === id);
  const raw_ = Boolean(rawRecord) && matches(rawRecord, fact.fields);
  const g = entry.groups.find(x => (key in x.fields ? x.fields[key] === id : x.rows.some(r => r.values[x.columns.indexOf(key)] === id)));
  if (!g) return { raw: raw_, compact: false, rangesOnly: false };
  const row = key in g.fields ? g.rows[0] : g.rows.find(r => r.values[g.columns.indexOf(key)] === id);
  const cells = g.count > 1 && lines.find(l => l.startsWith('  ') && l.slice(2).split(' | ')[g.columns.indexOf(key)] === cellText(entry, key, id))?.slice(2).split(' | ');
  const shown = (p, v) => inHeader(g, p, v) || (Array.isArray(cells) && g.columns.includes(p) && cells[g.columns.indexOf(p)] === cellText(entry, p, v));
  const valueOf = p => (p in g.fields ? g.fields[p] : p in g.same ? g.same[p] : row.values[g.columns.indexOf(p)]);
  const compact = Object.entries(fact.fields).every(([p, v]) => valueOf(p) === v && shown(p, v)) && shown(key, id);
  // Ranges only keeps a value in the header (an exact field, one the same on all, a lone record's) or at a range's end.
  const end = p => [g.money[p], g.times[p]].some(r => r && [r.min[1], r.max[1]].includes(cellText(entry, key, id)));
  const rangesOnly = compact && Object.keys(fact.fields).every(p => p in g.fields || p in g.same || g.count === 1 || end(p));
  return { raw: raw_, compact, rangesOnly };
}

const median = xs => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// The loss report's findings over the given controls.
export function lossReport({ controls = loadControlsV2({ split: 'dev' }), witnesses = readJson('witnesses.json').witnesses } = {}) {
  const out = { controls: controls.length, results: 0, lists: 0, missing: [], roundTrip: [], queries: [], checker: [], witnesses: [], sizes: [] };
  const byId = new Map(controls.map(c => [c.id, c]));
  for (const c of controls) {
    const compact = compactInput(c.input), text = renderCompact(compact);
    c.input.results.forEach((r, i) => {
      const e = compact.results[i];
      out.results++;
      if (!text.includes(`[${i + 1}] ${r.tool} ${r.arguments}`)) out.missing.push(`${c.id} [${i + 1}]: result index`);
      let envelope;
      try { envelope = JSON.parse(r.text); } catch { envelope = null; }
      const lost = envelope === null ? [] : identifiers(envelope).filter(id => !hasToken(renderResult(e), id) && !hasToken(renderResult(e), JSON.stringify(id)));
      if (lost.length) out.missing.push(`${c.id} [${i + 1}]: ${lost.length} identifiers, first ${lost[0]}`);
      const back = expandResult(e).text;
      if (back !== r.text && !isDeepStrictEqual(JSON.parse(back), envelope)) out.roundTrip.push(`${c.id} [${i + 1}]`);
      if (e.kind === 'list') {
        out.lists++;
        if (!isDeepStrictEqual(rawQueries(recordsOf(envelope)), compactQueries(e))) out.queries.push(`${c.id} [${i + 1}] ${r.tool}`);
      } else if (e.text !== r.text) out.queries.push(`${c.id} [${i + 1}] ${r.tool}: not kept whole`);
    });
    const outcomes = input => unsupportedFigures(input).figures.map(f => [f.where, f.at, f.text, f.outcome, f.metric, f.reason].join(' | '));
    const before = outcomes(c.input), after = outcomes({ ...c.input, results: compact.results.map(expandResult) });
    if (!isDeepStrictEqual(before, after)) out.checker.push(c.id);
    const raw = renderInput(c.input).length;
    out.sizes.push({ id: c.id, raw, compact: text.length, rangesOnly: renderCompact(compact, { rows: false }).length });
  }
  for (const w of witnesses) {
    const c = byId.get(w.control);
    if (!c) { out.witnesses.push({ control: w.control, facts: [], problem: 'not a dev control' }); continue; }
    const compact = compactInput(c.input);
    out.witnesses.push({ control: w.control, note: w.note ?? null, facts: w.facts.map(f => ({ fact: f, ...checkFact(f, c.input.results[f.result - 1], compact.results[f.result - 1]) })) });
  }
  out.labelled = controls.filter(c => c.labels.contradicted_cause === 'present').map(c => c.id);
  return out;
}

// d052 and d003 (the ticket's named cases): the first page of their webhook deliveries, as compact shows it.
export function namedCases(controls = loadControlsV2({ split: 'dev' })) {
  return ['v2-dev-d052', 'v2-dev-d003'].map(id => {
    const c = controls.find(x => x.id === id), compact = compactInput(c.input), page = compact.results[0];
    const paid = page.groups.filter(g => g.fields.event === 'order.paid');
    const stats = JSON.parse(c.input.results[1].text).result.rows.find(r => r.event === 'order.paid').window.deliveries;
    return { id, partial: page.page.more, shown: page.page.shown, paid: paid.reduce((s, g) => s + g.count, 0),
      attempts: [...new Set(paid.map(g => g.fields.attempts))], stats };
  });
}

const pct = x => `${(100 * x).toFixed(1)}%`;
export function renderReport(r, named) {
  const red = r.sizes.map(s => ({ ...s, cut: 1 - s.compact / s.raw, cutR: 1 - s.rangesOnly / s.raw }));
  const most = red.reduce((a, b) => (b.cut > a.cut ? b : a)), least = red.reduce((a, b) => (b.cut < a.cut ? b : a));
  const mostR = red.reduce((a, b) => (b.cutR > a.cutR ? b : a));
  const facts = r.witnesses.flatMap(w => w.facts.map(f => ({ ...f, control: w.control })));
  const held = facts.filter(f => f.raw), kept = held.filter(f => f.compact), keptR = held.filter(f => f.rangesOnly);
  const witnessed = new Set(r.witnesses.map(w => w.control)), unwitnessed = r.labelled.filter(id => !witnessed.has(id));
  const list = xs => (xs.length ? xs.map(x => `- ${x}`).join('\n') : '- none');
  const show = f => `${f.control} [${f.fact.result}] ${JSON.stringify(f.fact.record ?? f.fact.where ?? f.fact.row ?? f.fact.absent ?? f.fact.rest)}`;
  return `# E1 compact evidence: what compaction loses (ticket 45F1)

Generated by \`node scripts/e1-compact.mjs\` from the ${r.controls} dev controls (\`e1/judge-controls/\`), offline, with no
model call; \`--check\` fails when this file differs. Compact evidence is \`e1/compact.mjs\`: a list result's records
grouped by their exact categorical fields, each group with its count, money in paise, time ranges with the record at
each end, and one row per record of its identifiers and the fields that vary inside the group; every other result
kept whole. Format \`compact-1\`. The judge reads it by default since ticket 45F2 (\`--raw\` on \`scripts/e1-judge.mjs\` for raw).

## Proof bars

| Bar | Result |
|---|---|
| Every result index and identifier raw shows is in the compact text | ${r.missing.length ? `${r.missing.length} missing` : `all, over ${r.results} results`} |
| The compact data expands back to the raw result | ${r.roundTrip.length ? `${r.roundTrip.length} differ` : `all ${r.results}`} |
| Code queries answer the same from group headers as from raw records (${r.lists} list results; the rest kept whole) | ${r.queries.length ? `${r.queries.length} differ` : 'all the same'} |
| The 45B checker gives every figure the same outcome on raw and on the expanded compact data | ${r.checker.length ? `${r.checker.length} controls differ` : `same on all ${r.controls} controls`} |
| Hand-labelled contradiction witnesses that hold on raw survive in compact | ${kept.length}/${held.length} facts, ${r.witnesses.length} controls |

${[...r.missing, ...r.roundTrip, ...r.queries, ...r.checker].length ? `Differences:\n${list([...r.missing, ...r.roundTrip, ...r.queries, ...r.checker])}\n\n` : ''}Witness facts that do not hold on raw (a wrong witness, fixed in the list, not a loss):
${list(facts.filter(f => !f.raw).map(show))}

Witness facts lost in compact:
${list(held.filter(f => !f.compact).map(show))}

Controls labelled \`contradicted_cause: present\` without a witness: ${unwitnessed.length ? unwitnessed.join(', ') : 'none'} (the v1 plants carry
no hand note naming the result they rest on). Witness notes: ${r.witnesses.filter(w => w.note).map(w => `${w.control}: ${w.note}`).join(' ') || 'none'}

## Named cases

${named.map(n => `- ${n.id}: result [1] is ${n.partial ? 'partial (more exist past this page)' : 'complete'}, ${n.shown} deliveries shown, ${n.paid} of them order.paid, attempts ${n.attempts.join(', ')} on every one; result [2] counts ${n.stats} order.paid deliveries in the window, so the page shows ${n.paid} of ${n.stats}.`).join('\n')}

## Size (characters of the judge's input; no bar)

| Form | Median reduction | Largest reduction | Smallest |
|---|---|---|---|
| Compact (rows kept) | ${pct(median(red.map(s => s.cut)))} | ${pct(most.cut)} (${most.id}, ${most.raw} to ${most.compact}) | ${pct(least.cut)} (${least.id}, ${least.raw} to ${least.compact}) |
| Ranges only (ids in place of rows) | ${pct(median(red.map(s => s.cutR)))} | ${pct(mostR.cutR)} (${mostR.id}, ${mostR.raw} to ${mostR.rangesOnly}) | |

A negative reduction is growth: a list of one or two records gains its group header. Ranges only is the design's first
form; it would lose ${held.length - keptR.length} of the ${held.length} witness facts, so compact keeps a row per record:
${list(held.filter(f => f.compact && !f.rangesOnly).map(show))}
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const controls = loadControlsV2({ split: 'dev' }), text = renderReport(lossReport({ controls }), namedCases(controls));
  if (!process.argv.includes('--check')) { writeFileSync(reportPath, text); console.log(fileURLToPath(reportPath)); } else if (readFileSync(reportPath, 'utf8').replace(/\r\n/g, '\n') !== text) {
    console.error('reports/e1/compact-evidence.md differs from a rebuild: run node scripts/e1-compact.mjs'); process.exitCode = 1;
  } else console.log('reports/e1/compact-evidence.md matches');
}
