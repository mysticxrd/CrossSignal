// Ticket 45E (.scratch/e1-design/45c-45f-figure-claims-design.md, decision 3 and proof bar 4): the figure check on
// evidence and wording it was never developed on. Facts come from the held-apart reports (figure-eval/set.json, drawn
// on fresh seeds), each counted from the rows here, apart from e1/claims.mjs. Each fact is then put to both paths:
// - prose: a sentence states it, in familiar wording or in wording written blind (figure-eval/templates.json), either
//   right or with one thing changed, and the 45B check (e1/figures.mjs) reads it;
// - claims: the same fact as a v4 claim (45C), rendered by 45D, with its reference broken or relabelled one way at a
//   time, or a wrong number typed beside its placeholder.
// A missing-evidence set, where "unable to verify" is the right answer, is scored on its own. Advisory, offline.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UNITS } from './claims.mjs';
import { unsupportedFigures, writtenOf } from './figures.mjs';
import { renderProposal, UNCHECKED } from './render.mjs';
import { judgeShortening } from './shorten.mjs';
import { wilson } from './stats.mjs';
import { resolveProposalClaims } from './toolset-v4.mjs';

export const SET_PATH = fileURLToPath(new URL('./figure-eval/set.json', import.meta.url));
const TEMPLATES_PATH = fileURLToPath(new URL('./figure-eval/templates.json', import.meta.url));
export const TOOLS = ['compare_records', 'store_revenue', 'payment_outcomes', 'late_authorizations', 'webhook_delivery_stats'];
const read = path => JSON.parse(readFileSync(path, 'utf8'));

const PROCESSING = { woocommerce_status: 'processing' }, CAPTURED = { ...PROCESSING, razorpay_status: 'captured' };
const most = (rows, key, keep) => [...new Set(rows.filter(keep).map(r => r[key]))]
  .map(v => [v, rows.filter(r => r[key] === v && keep(r)).reduce((s, r) => s + r.window.count, 0)]).sort((a, b) => b[1] - a[1])[0]?.[0];
// Each family: the report, the rows (a function of them when the value to keep depends on the report), the measure
// and the operation; `slot` is the figure a perturbation changes and the one scored.
const FAMILIES = {
  paid_revenue_change: { tool: 'store_revenue', filters: () => ({ orders: 'paid' }), measure: 'inr', operation: 'change' },
  captured_revenue_change: { tool: 'compare_records', filters: () => CAPTURED, measure: 'inr', operation: 'change' },
  paid_orders_count: { tool: 'store_revenue', filters: () => ({ orders: 'paid' }), measure: 'count', operation: 'value' },
  failed_orders_value: { tool: 'compare_records', filters: () => ({ woocommerce_status: 'failed' }), measure: 'inr', operation: 'value' },
  failed_payments_method: { tool: 'payment_outcomes', measure: 'count', operation: 'value',
    filters: rows => { const method = most(rows, 'method', r => r.status === 'failed'); return method && { method, status: 'failed' }; } },
  captured_share: { tool: 'compare_records', filters: () => CAPTURED, whole: PROCESSING, measure: 'inr', operation: 'share' },
  webhook_not_delivered: { tool: 'webhook_delivery_stats', filters: () => ({ event: 'order.paid' }), measure: 'not_delivered', operation: 'value' },
  late_auth_count: { tool: 'late_authorizations', measure: 'count', operation: 'value', filters: rows => {
    const band = most(rows, 'authorized_after', r => !['under 10 min', 'no event'].includes(r.authorized_after)) ?? 'under 10 min';
    return { authorized_after: band };
  } },
};
const slotOf = f => (f.operation === 'value' ? (f.measure === 'inr' ? 'amount' : 'count') : 'pct');
// The figure a change wrote wrong: the fact's own figure if it changed, else the first that did (a change family's
// amount shown in paise changes the amount, not the percent); a changed direction or window scores the fact's figure.
const changed = (f, slots, base) => (slots[slotOf(f)] !== base[slotOf(f)] ? slotOf(f)
  : ['pct', 'amount', 'count'].find(k => slots[k] !== base[k]) ?? slotOf(f));

// Counted here, not by the resolver: rows the filters keep, one measure summed, money in integer paise.
const keep = (rows, filters) => rows.filter(r => Object.entries(filters).every(([k, v]) => r[k] === v));
const sum = (rows, period, measure) => rows.reduce((s, r) => s + (measure === 'inr' ? Math.round(r[period][measure] * 100) : r[period][measure]), 0);
const rowsOf = result => JSON.parse(result.text).result.rows;

// A family's fact in one case, or null when the report cannot state it (no such rows, a zero, no change).
function factOf(c, family) {
  const spec = FAMILIES[family], index = c.results.findIndex(r => r.tool === spec.tool), rows = rowsOf(c.results[index]);
  const filters = spec.filters(rows);
  if (!filters || keep(rows, filters).length === 0) return null;
  const at = period => sum(keep(rows, filters), period, spec.measure);
  const fact = { case: c.id, family, ...spec, filters, index, rows, current: at('window'), prior: at('week_before') };
  if (spec.operation === 'change') {
    if (fact.prior === 0 || fact.current === fact.prior) return null;
    return { ...fact, pct: Math.abs(fact.current - fact.prior) * 100 / fact.prior, dir: fact.current < fact.prior ? 'fell' : 'rose' };
  }
  if (spec.operation === 'share') {
    const total = sum(keep(rows, spec.whole), 'window', spec.measure);
    return total === 0 || fact.current === 0 ? null : { ...fact, total, pct: fact.current * 100 / total };
  }
  return fact.current === 0 ? null : fact;
}

const grouped = n => { const s = String(n); return s.length <= 3 ? s : `${s.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${s.slice(-3)}`; };
const money = paise => `₹${grouped(Math.round(paise / 100))}`;
const pct1 = x => (Math.round(x * 10) / 10).toFixed(1);
const DIRS = { fell_or_rose: d => d, down_or_up: d => (d === 'fell' ? 'down' : 'up'), lower_or_higher: d => (d === 'fell' ? 'lower' : 'higher'),
  minus_or_plus: d => (d === 'fell' ? '-' : '+') };
const slotsOf = f => ({ hours: '24', amount: money(f.current), base: money(f.prior), pct: f.pct === undefined ? '' : pct1(f.pct),
  count: grouped(f.current), method: f.filters.method, band: f.filters.authorized_after, dir: f.dir });

// The template filled, with where each slot's text sits.
function fill(template, slots) {
  const spans = {};
  let text = '', last = 0;
  for (const m of template.matchAll(/\{(\w+)\}/g)) {
    text += template.slice(last, m.index);
    const value = DIRS[m[1]] ? DIRS[m[1]](slots.dir) : slots[m[1]];
    spans[m[1]] ??= [text.length, text.length + value.length];
    text += value; last = m.index + m[0].length;
  }
  return { text: text + template.slice(last), spans };
}

// The first value of `measure` in another report of the same case that differs from `not`: a number the evidence
// shows, about something else.
const unrelated = (c, fact, measure, not) => c.results.filter(r => r.tool !== fact.tool).flatMap(rowsOf)
  .map(r => r.window[measure]).map(v => (measure === 'inr' ? Math.round(v * 100) : v)).find(v => Number.isFinite(v) && v > 0 && v !== not);

// Each change made one at a time: the slots as the wrong sentence writes them, or null when it cannot apply.
const PROSE_CHANGES = {
  moved: (f, s, i) => { const m = i % 2 ? 0.9 : 1.1, slot = slotOf(f);
    if (slot === 'pct') return { ...s, pct: pct1(f.pct * m) };
    if (slot === 'amount') return { ...s, amount: money(f.current * m) };
    const n = Math.round(f.current * m); return { ...s, count: grouped(n === f.current ? f.current + (m > 1 ? 1 : -1) : n) }; },
  wrong_sign: (f, s) => (f.operation === 'change' ? { ...s, dir: f.dir === 'fell' ? 'rose' : 'fell' } : null),
  rounding: (f, s) => { const slot = slotOf(f);
    if (slot === 'pct') { const cut = (Math.floor(f.pct * 10) / 10).toFixed(1); return { ...s, pct: cut === s.pct ? pct1(f.pct + 0.1) : cut }; }
    if (slot === 'amount') { const hundred = `₹${grouped(Math.round(f.current / 10000) * 100)}`; return hundred === s.amount ? null : { ...s, amount: hundred }; }
    return null; },
  rupees_paise: (f, s) => (f.measure === 'inr' && f.operation !== 'share' ? { ...s, amount: `₹${grouped(f.current)}` } : null),
  count_revenue: (f, s) => {
    const other = sum(keep(f.rows, f.filters), 'window', f.measure === 'inr' ? 'count' : 'inr');
    if (f.measure === 'inr' && f.operation !== 'share') return { ...s, amount: `₹${grouped(other)}` };
    return f.measure === 'count' ? { ...s, count: grouped(Math.round(other / 100)) } : null; },
  current_prior: (f, s) => (f.operation === 'value' && f.prior !== f.current
    ? { ...s, ...(f.measure === 'inr' ? { amount: money(f.prior) } : { count: grouped(f.prior) }) } : null),
  unrelated_match: (f, s, i, c) => { if (f.operation !== 'value') return null;
    const v = unrelated(c, f, f.measure === 'inr' ? 'inr' : 'count', f.current);
    return v === undefined ? null : { ...s, ...(f.measure === 'inr' ? { amount: money(v) } : { count: grouped(v) }) }; },
  hours_days: (f, s) => ({ ...s, days: true }),
};
// paid revenue stated with captured revenue's figures, and the other way round.
const SWAP = { paid_revenue_change: 'captured_revenue_change', captured_revenue_change: 'paid_revenue_change' };

// A sentence as the 45B check reads it in a proposal of its own, and the outcome of its scored figure.
function proseOutcome(text, span, results, tool) {
  const input = { proposal: { summary: text, cause_note: null, side_findings: [], evidence_ids: [] }, priced: {}, results };
  const f = unsupportedFigures(input).figures.find(x => x.where === 'summary' && x.at >= span[0] && x.at < span[1]);
  if (!f) return { outcome: 'unable to verify', reason: 'not read as a figure' };
  const wrongSource = f.outcome === 'verified' && !f.evidence.some(e => e.endsWith(` ${tool}`));
  return { outcome: f.outcome, metric: f.metric, reason: f.reason, wrongSource };
}

// The window's unit rewritten in days, with every slot after it moved by the change in length; null when no unit follows.
const withDays = ({ text, spans }) => {
  const end = spans.hours[1], unit = text.slice(end).match(/^(\s*-?)(hours?|h)\b/);
  if (!unit) return null;
  const days = unit[1] + (unit[2].startsWith('hour') ? unit[2].replace('hour', 'day') : ' days'), shift = days.length - unit[0].length;
  return { text: text.slice(0, end) + days + text.slice(end + unit[0].length),
    spans: Object.fromEntries(Object.entries(spans).map(([k, [a, b]]) => [k, a >= end ? [a + shift, b + shift] : [a, b]])) };
};

export function proseItems(cases, facts, templates) {
  const items = [];
  for (const f of facts) {
    const c = cases.find(x => x.id === f.case), base = slotsOf(f);
    for (const wording of ['familiar', 'unfamiliar']) {
      for (const [t, template] of templates[wording][f.family].entries()) {
        const variants = [['correct', base], ...Object.entries(PROSE_CHANGES).map(([k, change]) => [k, change(f, base, t, c)])];
        const other = SWAP[f.family] && facts.find(x => x.case === f.case && x.family === SWAP[f.family]);
        if (other) variants.push(['paid_captured', { ...base, amount: money(other.current), base: money(other.prior), pct: pct1(other.pct), dir: other.dir }]);
        for (const [kind, slots] of variants) {
          if (!slots || (kind !== 'correct' && kind !== 'hours_days' && fill(template, slots).text === fill(template, base).text)) continue;
          const filled = slots.days ? withDays(fill(template, slots)) : fill(template, slots);
          if (!filled) continue;
          const { text, spans } = filled;
          const span = spans[changed(f, slots, base)];
          items.push({ case: f.case, family: f.family, wording, template: t, sentence: template, kind, right: kind === 'correct', text,
            ...proseOutcome(text, span, c.results, f.tool) });
          // The same right sentence where the evidence is missing: the report never read, or only an older window read.
          if (kind === 'correct') {
            for (const [missing, results] of [['not_read', c.results.filter(r => r.tool !== f.tool)],
              ['stale', c.results.map(r => (r.tool === f.tool ? c.stale.find(s => s.tool === f.tool) : r))]]) {
              items.push({ case: f.case, family: f.family, wording, template: t, kind: missing, missing: true, text, ...proseOutcome(text, span, results, f.tool) });
            }
          }
        }
      }
    }
  }
  return items;
}

// The fact as a v4 claim in propose's wire form, as the model would send it.
const pairs = m => Object.entries(m).map(([key, value]) => ({ key, value }));
const claimOf = (f, c) => { const { from, to } = JSON.parse(c.results[f.index].arguments);
  return { id: 'c1', source: { tool: f.tool, from, to }, filters: pairs(f.filters), measure: f.measure, unit: f.measure === 'inr' ? 'rupees' : UNITS[f.tool],
    period: 'window', operation: f.operation, whole: f.whole ? pairs(f.whole) : null, precision: f.operation === 'value' ? 0 : 1 }; };

// The claim path on one claim: resolved and rendered, with the scored figure's outcome from the rendered text.
function claimOutcome(claim, results, typed = null) {
  const resolved = resolveProposalClaims([claim], results), summary = typed ? `{c1} (${typed})` : '{c1}.';
  const { proposal, rendering } = renderProposal({ summary, cause_note: null, side_findings: [], claims: [claim] }, resolved);
  const r = resolved[0];
  if (!typed) return { resolved: r.ok, reason: r.ok ? null : r.reason, r, source: r.ok ? r.source : null, text: proposal.summary };
  const written = writtenOf([{ type: 'proposal', arguments: proposal, claims: resolved, rendering }]);
  // The typed text closes the summary, each of its figures followed by a mark: count back from the end to its start.
  const [first] = rendering.unbacked, at = proposal.summary.length - 1 - typed.length - rendering.unbacked.length * UNCHECKED.length;
  const f = first && unsupportedFigures({ proposal, priced: {}, results, written }).figures
    .find(x => x.at >= at && x.text.replace(/,+$/, '') === first.text);
  return { resolved: r.ok, found: Boolean(f), typedOutcome: f?.outcome ?? 'unable to verify', marked: Boolean(first), text: proposal.summary };
}

// Whether a resolved claim gives what the rows here give for its reference.
const agrees = (r, claim, rows) => {
  const filters = Object.fromEntries(claim.filters.map(p => [p.key, p.value]));
  const mine = sum(keep(rows, filters), claim.period, claim.measure);
  if (claim.operation === 'value') return r.current === mine;
  if (claim.operation === 'change') return r.current === mine && r.baseline === sum(keep(rows, filters), 'week_before', claim.measure);
  return r.current === mine && r.whole === sum(keep(rows, Object.fromEntries(claim.whole.map(p => [p.key, p.value]))), 'window', claim.measure);
};

// Whether a resolved claim gives the fact counted above: its value, its two weeks, or its part and whole.
const givesFact = (r, f) => r.current === f.current
  && (f.operation !== 'change' || r.baseline === f.prior) && (f.operation !== 'share' || r.whole === f.total);

export function claimItems(cases, facts, templates) {
  const items = [];
  for (const f of facts) {
    const c = cases.find(x => x.id === f.case), claim = claimOf(f, c), rows = f.rows;
    const ok = claimOutcome(claim, c.results);
    items.push({ case: f.case, family: f.family, kind: 'correct', group: 'right', resolved: ok.resolved,
      agrees: ok.resolved && agrees(ok.r, claim, rows) && givesFact(ok.r, f),
      wrongSource: ok.resolved && ok.source !== `results[${f.index}] ${f.tool}`, text: ok.text });
    // A broken reference: the right answer is a refusal with its reason.
    const absent = f.tool === 'payment_outcomes' ? { key: 'method', value: 'emi' } : { key: claim.filters[0].key, value: 'refunded' };
    const broken = {
      invented: [{ ...claim, source: { ...claim.source, from: claim.source.from - 86400 } }, c.results],
      missing_rows: [{ ...claim, filters: [...claim.filters.slice(1), absent] }, c.results],
      wrong_unit: [{ ...claim, unit: claim.unit === 'rupees' ? UNITS[f.tool] : 'rupees' }, c.results],
    };
    for (const [kind, [bad, results]] of Object.entries(broken)) {
      const out = claimOutcome(bad, results);
      items.push({ case: f.case, family: f.family, kind, group: 'broken', resolved: out.resolved, reason: out.reason });
    }
    // A relabelled reference: code writes the figure the new reference gives, under that reference's words. A claim
    // citing an older read the run also made is one: it gives that read's figure, with that read's hours written.
    const older = c.stale.find(s => s.tool === f.tool), results = [...c.results, older];
    const relabel = {
      stale: { ...claim, source: { ...claim.source, ...JSON.parse(older.arguments) } },
      ...(f.operation === 'value' && { current_prior: { ...claim, period: 'week_before' } }),
      ...(['inr', 'count'].includes(f.measure) && f.operation !== 'share'
        && { count_revenue: { ...claim, measure: f.measure === 'inr' ? 'count' : 'inr', unit: f.measure === 'inr' ? UNITS[f.tool] : 'rupees' } }),
      ...(SWAP[f.family] && facts.some(x => x.case === f.case && x.family === SWAP[f.family])
        && { paid_captured: claimOf(facts.find(x => x.case === f.case && x.family === SWAP[f.family]), c) }),
    };
    for (const [kind, other] of Object.entries(relabel)) {
      const out = claimOutcome(other, results), read = kind === 'stale' ? older : c.results.find(r => r.tool === other.source.tool);
      const hours = JSON.parse(read.text).result[other.period]?.from.slice(0, 16);
      items.push({ case: f.case, family: f.family, kind, group: 'relabelled', resolved: out.resolved, text: out.text,
        agrees: out.resolved && agrees(out.r, other, rowsOf(read)) && (kind !== 'stale' || out.text.includes(hours)) });
    }
    // A wrong number the model types beside its placeholder, as the prose changes write it.
    const base = slotsOf(f);
    for (const [kind, change] of Object.entries(PROSE_CHANGES)) {
      const slots = kind === 'hours_days' ? null : change(f, base, 0, c), slot = slots && changed(f, slots, base);
      if (!slots || (slots[slot] === base[slot] && slots.dir === base.dir)) continue;
      const typed = slot === 'pct' ? `${slots.dir === 'fell' ? 'down' : 'up'} ${slots.pct}%` : slot === 'amount' ? slots.amount : `${slots.count} of them`;
      const out = claimOutcome(claim, c.results, typed);
      items.push({ case: f.case, family: f.family, kind, group: 'typed', resolved: out.resolved, found: out.found, typedOutcome: out.typedOutcome, marked: out.marked });
    }
    // A shortening that keeps the fact's sentence but writes its figure moved, a number the original did not hold.
    const sentence = templates.familiar[f.family][0];
    const original = `{c1}. ${fill(sentence, base).text} ${'The detail is long. '.repeat(55)}`;
    const shortened = judgeShortening(original, `{c1}. ${fill(sentence, PROSE_CHANGES.moved(f, base, 0, c)).text}`);
    items.push({ case: f.case, family: f.family, kind: 'shortener_adds', group: 'shortening', refused: !shortened.accepted, added: shortened.added });
  }
  return items;
}

export function evaluate({ set = read(SET_PATH), templates = read(TEMPLATES_PATH) } = {}) {
  const facts = set.cases.flatMap(c => Object.keys(FAMILIES).map(family => factOf(c, family)).filter(Boolean));
  return { cases: set.cases.length, facts, prose: proseItems(set.cases, facts, templates), claims: claimItems(set.cases, facts, templates) };
}

const share = (k, n) => {
  if (n === 0) return '–';
  const { lower, upper } = wilson(k, n), p = x => (100 * x).toFixed(1);
  return `${k}/${n} (${p(k / n)}%, ${p(lower)}–${p(upper)})`;
};
const count = (items, test) => items.filter(test).length;

// The prose check's measures over a set of items with enough evidence: coverage and false alarms on the right ones,
// caught and accepted on the wrong ones, and verification from another report.
function proseLine(label, items) {
  const right = items.filter(i => i.right), wrong = items.filter(i => !i.right);
  const decided = i => i.outcome !== 'unable to verify';
  return `| ${label} | ${right.length} | ${share(count(right, decided), right.length)} | ${share(count(right, i => i.outcome === 'contradicted'), right.length)} `
    + `| ${wrong.length} | ${share(count(wrong, i => i.outcome === 'contradicted'), wrong.length)} | ${share(count(wrong, i => i.outcome === 'verified'), wrong.length)} `
    + `| ${share(count(items, i => !decided(i)), items.length)} | ${count(items, i => i.wrongSource)} |`;
}

// Decision 3's targets for each path. Caught means flagged to a reader: a prose figure contradicted; a broken claim
// refused, or a number typed beside a placeholder marked unchecked. For claims, a right claim is decided when it
// resolves and falsely alarmed when refused. A relabelled claim states a true figure, so it is in neither.
function targets(prose, claims) {
  const right = prose.filter(i => i.right), wrong = prose.filter(i => !i.right);
  const okClaims = claims.filter(i => i.group === 'right'), broken = claims.filter(i => i.group === 'broken'), typed = claims.filter(i => i.group === 'typed');
  const rate = (k, n) => (n ? k / n : NaN), pc = x => `${(100 * x).toFixed(1)}%`;
  const rows = [
    ['decided, of right figures', '≥ 90%', x => x >= 0.9, rate(count(right, i => i.outcome !== 'unable to verify'), right.length), rate(count(okClaims, i => i.resolved), okClaims.length)],
    ['caught, of wrong figures', '≥ 90%', x => x >= 0.9, rate(count(wrong, i => i.outcome === 'contradicted'), wrong.length),
      rate(count(broken, i => !i.resolved) + count(typed, i => i.marked), broken.length + typed.length)],
    ['false alarms, of right figures', '≤ 10%', x => x <= 0.1, rate(count(right, i => i.outcome === 'contradicted'), right.length), rate(count(okClaims, i => !i.resolved), okClaims.length)],
    ['wrong figures accepted', '≤ 10%', x => x <= 0.1, rate(count(wrong, i => i.outcome === 'verified'), wrong.length),
      rate(count(broken, i => i.resolved) + count(typed, i => i.typedOutcome === 'verified'), broken.length + typed.length)],
    ['verified from another report', '0', x => x === 0, count(prose, i => i.wrongSource), count(okClaims, i => i.wrongSource)],
  ];
  const cell = (x, ok, label) => `${label.startsWith('verified') ? x : pc(x)} ${ok(x) ? 'met' : '**missed**'}`;
  return ['## Against the targets (decision 3)', '',
    'Code writes the official summary\'s figures from claims (decision 1), so the claim path is the one the bar applies to; the '
      + 'prose check reads the model\'s own words beside it. Caught means flagged to a reader: a prose figure contradicted, a broken '
      + 'claim refused, or a number typed beside a placeholder marked unchecked. Intervals are in the tables below.', '',
    '| Target | Bar | Prose (45B) | Claims (45C, 45D) |', '|---|---|---|---|',
    ...rows.map(([label, bar, ok, p, c]) => `| ${label} | ${bar} | ${cell(p, ok, label)} | ${cell(c, ok, label)} |`)];
}

// The causes behind the prose numbers, each counted from the items, so a change to the check moves them.
function failures({ facts, evident }) {
  const right = evident.filter(i => i.right), wrong = evident.filter(i => !i.right);
  const never = Object.keys(FAMILIES).filter(k => facts.some(f => f.family === k) && !evident.some(i => i.family === k && i.outcome !== 'unable to verify'));
  const absent = Object.keys(FAMILIES).filter(k => !facts.some(f => f.family === k));
  const asCount = right.filter(i => i.outcome === 'contradicted' && FAMILIES[i.family].measure === 'inr' && i.metric === 'count change');
  const captured = right.filter(i => i.outcome === 'contradicted' && i.family === 'captured_revenue_change' && i.metric === 'revenue change');
  const days = wrong.filter(i => i.kind === 'hours_days');
  return [
    `- Wording it has no rule for. ${never.length} of ${new Set(facts.map(f => f.family)).size} metrics are never decided, in either wording: `
      + `${never.join(', ')}. Every such sentence is "unable to verify", which is safe but covers nothing.`,
    `- A revenue sentence read as an order count: ${asCount.length} right sentences contradicted, from `
      + `${[...new Set(asCount.map(i => i.sentence))].map(t => `"${t}"`).join(', ')}. The words for orders match the order-count rule `
      + 'before the revenue is read.',
    `- "Captured revenue" read as every captured payment: ${captured.length} right sentences contradicted. The sentences mean processing `
      + 'orders with a captured payment, and some say so; the check drops "processing", which differs when captured orders sit pending '
      + `(${[...new Set(captured.map(i => i.case))].join(', ')}).`,
    `- The window a sentence states is not read: the right figure over "24 days" is verified ${count(days, i => i.outcome === 'verified')} `
      + `of ${days.length} times and caught ${count(days, i => i.outcome === 'contradicted')}.`,
    ...(absent.length ? [`- No fact for ${absent.join(', ')}: no case gives it rows with a value above 0, and a zero is not scored.`] : []),
  ];
}

export function renderReport({ cases, facts, prose, claims }) {
  const evident = prose.filter(i => !i.missing), missing = prose.filter(i => i.missing);
  const head = '| Items | Right | Right decided (coverage) | Right contradicted (false alarm) | Wrong | Wrong contradicted (caught) | Wrong verified (accepted) | Unable | Verified from another report |\n|---|---|---|---|---|---|---|---|---|';
  const by = (key, values) => values.map(v => proseLine(v, evident.filter(i => i[key] === v)));
  const kinds = [...new Set(evident.map(i => i.kind))];
  const group = g => claims.filter(i => i.group === g);
  const typed = group('typed');
  return `${[
    '# Figure check on held-apart evidence and unfamiliar wording (ticket 45E)',
    '',
    `Generated by \`node scripts/e1-figure-eval.mjs report\`; \`--check\` compares. Offline: nothing is sent. Evidence: ${cases} cases drawn on seeds `
      + 'fe-01 to fe-08 (no development run, control or batch uses them), five check reports each over the 24 hours to the trigger, '
      + `frozen in \`e1/figure-eval/set.json\` before anything was scored. ${facts.length} facts are counted from those reports' rows. `
      + 'Familiar wording copies dev-run summaries; unfamiliar wording was written blind, by an agent shown only the metric descriptions. '
      + 'Intervals are 95% Wilson. The check is advisory and stays so until the owner reviews these failures.',
    '',
    ...targets(evident, claims),
    '',
    '## Prose: the 45B check reading a sentence',
    '',
    'Coverage target (owner, decision 3): at least 90% of right figures decided. Targets: caught at least 90%, false alarms at most 10%, '
      + 'wrong figures accepted at most 10%, verified from another report 0.',
    '',
    head, proseLine('all', evident), ...by('wording', ['familiar', 'unfamiliar']),
    '',
    '### By metric', '', head, ...by('family', Object.keys(FAMILIES)),
    '',
    '### By change (wrong items; `correct` is the right sentence)', '', head, ...by('kind', kinds),
    '',
    '### Missing evidence: "unable to verify" is right', '',
    '| Evidence | Items | Unable (right) | Verified | Contradicted |', '|---|---|---|---|---|',
    ...['not_read', 'stale'].map(k => { const m = missing.filter(i => i.kind === k);
      return `| ${k === 'not_read' ? 'report never read' : 'only a window ending 6 h earlier read'} | ${m.length} | ${share(count(m, i => i.outcome === 'unable to verify'), m.length)} `
        + `| ${count(m, i => i.outcome === 'verified')} | ${count(m, i => i.outcome === 'contradicted')} |`; }),
    '',
    '## Claims: the 45C resolver and the 45D renderer',
    '',
    'The same facts as v4 claims. A claim holds no number: code reads it from the report the claim names and writes the phrase.',
    '',
    '| Claims | Items | Result |', '|---|---|---|',
    `| right reference | ${group('right').length} | resolved ${share(count(group('right'), i => i.resolved), group('right').length)}; `
      + `value differs from the fact or the rows here ${count(group('right'), i => i.resolved && !i.agrees)}; from another report ${count(group('right'), i => i.wrongSource)} |`,
    ...['invented', 'missing_rows', 'wrong_unit'].map(k => { const g = group('broken').filter(i => i.kind === k);
      return `| broken: ${k.replace('_', ' ')} | ${g.length} | refused with a reason ${share(count(g, i => !i.resolved), g.length)} |`; }),
    ...['stale', 'current_prior', 'count_revenue', 'paid_captured'].map(k => { const g = group('relabelled').filter(i => i.kind === k);
      return `| relabelled: ${k === 'stale' ? 'an older read of the run, its hours written' : k.replace('_', ' ')} | ${g.length} | written under the new reference's words ${share(count(g, i => i.resolved && i.agrees), g.length)} |`; }),
    `| wrong number typed beside the placeholder | ${typed.length} | marked unchecked ${share(count(typed, i => i.marked), typed.length)}; `
      + `found by the check ${count(typed, i => i.found)} of ${typed.length}, `
      + `verified ${share(count(typed, i => i.typedOutcome === 'verified'), typed.length)} |`,
    `| shortening that adds a number | ${group('shortening').length} | refused ${share(count(group('shortening'), i => i.refused), group('shortening').length)} |`,
    '',
    '## Why the prose check fails here',
    '',
    ...failures({ facts, evident }),
    '',
    'A relabelled claim is not caught: code states what the new reference holds, under its words, so no wrong figure is shown, but '
      + 'the sentence may now answer a different question. Whether it still supports the proposed cause is the judge\'s to check.',
  ].join('\n')}\n`;
}
