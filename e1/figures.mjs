// Ticket 42 (.scratch/e1-design/23-judge-v2-design.md, section 6 decision 7): `unsupported_figure`, the code check
// beside the faithfulness judge. Every figure a proposal writes (its summary, cause note and side findings) is traced
// to what the run read: a value a result shows, a priced figure, or arithmetic on one result's values (owner's rule B,
// 2026-12-11). It reads the judge's input alone (`judgeInput`), never the answer key, and sits beside pass,
// observe-only: it lists, it never fails a run. It is not a grader source, so no grader version moves.
//
// The search is bounded on purpose. Each allowed derivation makes more numbers reachable, so a wrong figure can pass
// by coincidence: sums are of a whole field, a whole field within one value of a sibling field ("all pending orders"),
// or two or three records of a field with at most SHORT values; ratios only pair comparable values, two in one record
// or one field across at most SHORT records (a day against the week before). `scripts/e1-figures.mjs --perturb`
// measures the coincidence rate by class. On dev-1 and dev-2 it is about 1% for exact amounts, but 63% for small counts
// and 90% for percents: a real result shows ~500 measured numbers, so code cannot tell a wrong count or percent there.

// The longest list of one field that sums of a few records and cross-record comparisons are taken over.
const SHORT = 8;
const WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SCALE = { k: 1e3, l: 1e5, lakh: 1e5, lakhs: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 };
const APPROX = /(?:~|≈|about|around|roughly|approx(?:imately)?\.?|nearly|almost|some|over|under)\s*$/i;
// Envelope bookkeeping the model sees but that states nothing about the store.
const SKIP_KEYS = new Set(['calls_left']);
// Fields that name or reach a record rather than measure anything: their digits (an order id, a phone number, an
// email's 253) are shown, so a number equal to one is traced as `id`, but they never support an amount in rupees, and
// no sum or ratio is taken over them. Counting them as measures took a real result from ~500 numbers to ~1,200.
// Razorpay states amounts in paise; a summary states rupees.
const PAISE_KEY = /^(?:amount|amount_refunded|fee|tax)$|_paise$/;
// Fields that hold an instant: an epoch there is a date and a time, never a value.
const TIME_KEY = /(?:^|_)(?:at|from|to|time|timestamp)$/;
// WooCommerce repeats an order's id as the string `number`.
const ID_KEY = /(?:^|_)(?:id|ids|sha|phone|email|url|login|ref|order_number|transaction_id|payment_id|event_id)$|^(?:id|number|html_url)$/;
// The words that make a bare 20xx a year ("in 2025"); without one it is a count or an amount ("2025 orders").
const YEAR_BEFORE = /(?:\b(?:in|since|during|until|year|fy|q[1-4]|early|late|mid)\s+)$/i;
// A value's field is its key under its parent's path, record indices dropped: an order's `total` and its line items'
// `total` are two fields, so a parent is never summed with its own parts.
const fieldOf = (path, key) => `${path.replace(/(?:\.[^.[\]]+|\[\d+\])$/, '').replace(/\[\d+\]/g, '[]')}#${key}`;

const pad = n => String(n).padStart(2, '0');
// An instant as IST date and time, the store's clock.
const ist = ms => { const d = new Date(ms + 19800000); return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` }; };

// What one result shows: numbers keyed for comparison, and the dates, times, instants (a date with its own time) and
// literal tokens it holds.
// A call's arguments add the dates and times of the window it asked for, never numbers: the window is what the
// result is about, while a number the model typed into its own request shows nothing.
function readResult(text, args = null) {
  const nums = [], ids = new Set(), entities = new Set(), dates = new Set(), times = new Set(), instants = new Set(), literal = text, labels = new Map();
  const at = t => { dates.add(t.date); times.add(t.time); instants.add(`${t.date} ${t.time}`); };
  const scanString = (s, key, record, field) => {
    if (record && key && s.length <= 40 && !/^-?[\d.]+$/.test(s)) (labels.get(record) ?? labels.set(record, {}).get(record))[key] = s;
    for (const m of s.matchAll(/(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?(Z)?)?/g)) {
      if (m[6]) at(ist(Date.parse(m[0])));
      if (m[4]) at({ date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` });
      else dates.add(`${m[1]}-${m[2]}-${m[3]}`);
    }
    for (const m of s.matchAll(/(?<![\d.])(20\d{2})(\d{2})(\d{2})(?![\d.])/g)) dates.add(`${m[1]}-${m[2]}-${m[3]}`);
    for (const m of s.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/g)) times.add(`${pad(m[1])}:${m[2]}`);
    // A string that is a number is a value of its field; numbers inside prose count only as shown.
    if (/^-?\d+(?:\.\d+)?$/.test(s.trim())) nums.push({ v: Number(s), key, record, field });
    else for (const m of s.replace(/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?Z?)?|\b\d{1,2}:\d{2}\b/g, ' ').matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) nums.push({ v: Number(m[0].replace(/,/g, '')), key: null, record: null });
  };
  const walk = (x, key, record, path) => {
    if (key && ID_KEY.test(key)) { if (record) entities.add(record); for (const m of String(typeof x === 'object' ? JSON.stringify(x) : x).matchAll(/\d+/g)) ids.add(Number(m[0])); return; }
    if (typeof x === 'number') {
      if (key && TIME_KEY.test(key) && x > 1.6e9 && x < 2.2e9) at(ist(x * 1000)); else nums.push({ v: key && PAISE_KEY.test(key) ? x / 100 : x, key, record, field: key && fieldOf(path, key) });
    } else if (typeof x === 'string') scanString(x, key, record, key && fieldOf(path, key));
    else if (Array.isArray(x)) {
      // A GA4 row's metric values are one record, the row: revenue over purchases is a ratio within it.
      x.forEach((y, i) => walk(y, key === 'metricValues' ? `${key}.${i}` : key, y && typeof y === 'object' && key !== 'metricValues' ? `${path}[${i}]` : record, `${path}[${i}]`));
    } else if (x && typeof x === 'object') {
      for (const [k, y] of Object.entries(x)) if (!SKIP_KEYS.has(k)) walk(y, k === 'value' && key?.startsWith('metricValues') ? key : k, record, `${path}.${k}`);
    }
  };
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  walk(parsed, null, '$', '$');
  if (args) {
    const asked = readResult(typeof args === 'string' ? args : JSON.stringify(args));
    for (const d of asked.dates) dates.add(d);
    for (const t of asked.times) times.add(t);
    for (const t of asked.instants) instants.add(t);
  }
  return { nums, ids, entities, dates, times, instants, literal, labels };
}

// Values one result's arithmetic reaches, each with how: sums, averages, ratios and percents (rule B, items 2-4).
function derive({ nums, labels = new Map(), entities = new Set() }) {
  const out = [], byKey = new Map(), byRecord = new Map();
  const add = (v, how) => { if (Number.isFinite(v)) out.push({ v, how }); };
  // An average is of records of one kind, each with its own id (orders, payments): over category rows (paid
  // against pending revenue) it means nothing, and it would reach one more number by coincidence.
  const average = (list, sum) => { if (list.length > 1 && list.every(n => entities.has(n.record))) add(sum / list.length, 'average'); };
  for (const n of nums) {
    const f = n.field ?? n.key;
    if (f) (byKey.get(f) ?? byKey.set(f, []).get(f)).push(n);
    if (n.record) (byRecord.get(n.record) ?? byRecord.set(n.record, []).get(n.record)).push(n);
  }
  for (const list of byKey.values()) {
    const vs = list.map(n => n.v);
    add(vs.reduce((a, b) => a + b, 0), 'sum');
    average(list, vs.reduce((a, b) => a + b, 0));
    // Sums of two or three records, and one field compared across records (sessions on one day against the week
    // before), only over a short list: over a long one they reach almost any number (the coincidence rate).
    if (vs.length > SHORT) continue;
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
      add(vs[i] + vs[j], 'sum');
      for (let k = j + 1; k < vs.length; k++) add(vs[i] + vs[j] + vs[k], 'sum');
      for (const [a, b] of [[vs[i], vs[j]], [vs[j], vs[i]]]) if (b) { add(a / b, 'ratio'); add(a / b * 100, 'percent'); add((a - b) / b * 100, 'percent'); }
    }
  }
  // Two values in one record: a total over its count, a share, a window against its week before.
  for (const list of byRecord.values()) for (const a of list) for (const b of list) if (a !== b && b.v) {
    add(a.v / b.v, 'ratio'); add(a.v / b.v * 100, 'percent'); if (a.key === b.key) add((a.v - b.v) / b.v * 100, 'percent');
  }
  // Field totals over each other, and a field's total and average within one value of a sibling string field.
  const totals = [...byKey.values()].filter(l => l.length > 1).map(l => l.reduce((s, n) => s + n.v, 0));
  for (const a of totals) for (const b of totals) if (a !== b && b) { add(a / b, 'ratio'); add(a / b * 100, 'percent'); }
  for (const list of byKey.values()) {
    const groups = new Map();
    for (const n of list) for (const [k, s] of Object.entries(labels.get(n.record) ?? {})) {
      const g = `${k}=${s}`;
      const [sum, members] = groups.get(g) ?? [0, []];
      groups.set(g, [sum + n.v, [...members, n]]);
    }
    for (const [sum, members] of groups.values()) { add(sum, 'sum'); average(members, sum); }
  }
  return out;
}

// The figures one text writes, each with its kind and, for a number, the tolerance its writing allows.
function figuresIn(text, where) {
  const found = [], taken = [];
  const claim = (m, fig) => { if (taken.some(([a, b]) => m.index < b && a < m.index + m[0].length)) return; taken.push([m.index, m.index + m[0].length]); found.push({ ...fig, text: m[0].trim(), where, at: m.index }); };
  // A record id (pay_…, msg_…) holds a digit; a template name (order_confirmed) doesn't.
  for (const m of text.matchAll(/\b[a-z]{2,6}_(?=[A-Za-z]*\d)[A-Za-z0-9]{8,}\b/g)) claim(m, { kind: 'id' });
  // The window a summary frames itself by ("the last 24h", "in two hours") is the trigger's or the plan's, not a
  // record's: it is skipped, never traced.
  for (const m of text.matchAll(new RegExp(`\\b(?:last|past|next|previous|in|within|every)\\s+(?:\\d+|${WORDS.join('|')})\\s?-?(?:h|hrs?|hours?|days?|weeks?|min(?:ute)?s?)\\b`, 'gi'))) taken.push([m.index, m.index + m[0].length]);
  for (const m of text.matchAll(/\b\d+\.\d+\.\d+\b/g)) claim(m, { kind: 'version' });
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?/g)) {
    claim(m, { kind: 'date', date: `${m[1]}-${m[2]}-${m[3]}`, ...(m[4] && { time: `${m[4]}:${m[5]}` }) });
  }
  const mon = `(${MONTHS.join('|')})[a-z]*\\.?`;
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${mon}(?:\\s+(\\d{4}))?\\b|\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'gi'))) {
    const [day, month, year] = m[1] ? [m[1], m[2], m[3]] : [m[5], m[4], m[6]];
    claim(m, { kind: 'date', monthDay: `${pad(MONTHS.indexOf(month.toLowerCase().slice(0, 3)) + 1)}-${pad(day)}`, ...(year && { year }) });
  }
  for (const m of text.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/g)) claim(m, { kind: 'time', time: `${pad(m[1])}:${m[2]}` });
  for (const m of text.matchAll(/(?<![\d,.₹])\b(20\d{2})\b(?![\d.%]|,\d)/g)) {
    if (YEAR_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))) claim(m, { kind: 'date', year: m[1] });
  }
  for (const m of text.matchAll(/(₹\s?)?(\d[\d,]*(?:\.\d+)?)\s?(k|L|lakhs?|crores?|cr)?(?![A-Za-z])(\s?%)?/gi)) {
    const digits = m[2].replace(/,/g, ''), scale = SCALE[(m[3] ?? '').toLowerCase()] ?? 1;
    const decimals = (digits.split('.')[1] ?? '').length, before = text.slice(Math.max(0, m.index - 14), m.index);
    const approx = APPROX.test(before) || scale !== 1;
    claim(m, { kind: m[4] ? 'percent' : 'number', value: Number(digits) * scale, rupees: Boolean(m[1]),
      // Half a unit of the last digit written, or 5% when the text marks it approximate.
      tol: Math.max(0.5 * 10 ** -decimals * scale, approx ? Number(digits) * scale * 0.05 : 0) });
  }
  for (const m of text.matchAll(new RegExp(`\\b(${WORDS.join('|')})\\b`, 'gi'))) claim(m, { kind: 'number', value: WORDS.indexOf(m[1].toLowerCase()) + 2, tol: 0 });
  return found.sort((a, b) => a.at - b.at);
}

// Within the writing's tolerance, or an amount written in whole rupees with the paise dropped (₹1,30,756 for
// 130756.55); counts and percents round.
const near = (fig, v, tol = fig.tol) => {
  const off = Math.abs(v) - fig.value;
  return Math.abs(off) <= tol + 1e-9 || (fig.kind === 'number' && (fig.rupees || fig.value >= 1000) && Number.isInteger(fig.value) && off >= 0 && off < 1);
};

// Where a figure comes from, or null: 'shown', 'priced', or the derivation that reaches it.
function trace(fig, results, pricedValues) {
  if (fig.kind === 'id' || fig.kind === 'version') return results.some(r => r.literal.includes(fig.text)) ? 'shown' : null;
  if (fig.kind === 'time') return results.some(r => r.times.has(fig.time)) ? 'shown' : null;
  if (fig.kind === 'date') {
    const hit = d => (fig.date ? d === fig.date : (!fig.monthDay || d.slice(5) === fig.monthDay) && (!fig.year || d.startsWith(fig.year)));
    // A date with a time is one instant a result shows, never a record's date with another value's time.
    if (fig.date && fig.time) return results.some(r => r.instants.has(`${fig.date} ${fig.time}`)) ? 'shown' : null;
    return results.some(r => [...r.dates].some(hit)) ? 'shown' : null;
  }
  if (fig.kind === 'number') {
    if (results.some(r => r.nums.some(n => near(fig, n.v)))) return 'shown';
    if (pricedValues.some(v => near(fig, v))) return 'priced';
    if (Number.isInteger(fig.value) && !fig.rupees && results.some(r => r.ids.has(fig.value))) return 'id';
  }
  for (const r of results) {
    const hit = r.derived.find(d => (fig.kind === 'percent') === (d.how === 'percent') && near(fig, d.v));
    if (hit) return hit.how;
    if (fig.kind === 'percent' && r.nums.some(n => near(fig, n.v))) return 'shown';
  }
  return null;
}

// The figures code priced from the proposal: its counts as they are, its paise in rupees; never the order ids it lists.
export const pricedFigures = priced => Object.entries(priced ?? {}).filter(([, v]) => typeof v === 'number')
  .map(([k, v]) => (k.endsWith('_paise') ? v / 100 : v));

// The figures of one judge input, each traced: { figures: [{ text, where, kind, by }], unsupported: [...] }.
export function unsupportedFigures(input, { readResults = input.results.map(r => readResult(r.text, r.arguments)) } = {}) {
  const results = readResults.map(r => (r.derived ? r : { ...r, derived: derive(r) }));
  const pricedValues = pricedFigures(input.priced);
  const texts = [['summary', input.proposal.summary ?? ''], ['cause_note', input.proposal.cause_note ?? ''],
    ...(input.proposal.side_findings ?? []).map((s, i) => [`side_findings[${i}]`, s.summary ?? ''])];
  const figures = texts.flatMap(([where, text]) => figuresIn(text, where)).map(f => ({ ...f, by: trace(f, results, pricedValues) }));
  return { figures, unsupported: figures.filter(f => !f.by) };
}

export { figuresIn, readResult, derive, trace };
