// Ticket 45D (.scratch/e1-design/45c-45f-figure-claims-design.md, control flow 3-4): code writes each figure. A claim
// resolved by e1/claims.mjs becomes one whole phrase: the metric with every row filter it kept, the direction, the
// amount or percent, and the period it is set against. The model chose where the phrase goes and wrote the words
// around it, never the number, so correct arithmetic cannot sit beside "rose" or beside another metric. A claim code
// could not resolve, or a placeholder no claim names, is written as a plain statement of uncertainty; its reason stays
// in the record. A figure the model typed itself is marked unchecked, never rewritten: the check stays advisory.
//
// A verified figure says what the records hold. It does not show that the proposed cause made it: that stays the
// judge's and the grader's to check.
//
// Owner's decision A (2026-12-12): the rendered proposal is the official one. The loop logs it as the proposal's
// arguments, so pricing and approval bind to it, and keeps the model's own texts beside it in `rendering`.
import { readFileSync } from 'node:fs';
import { sha256 } from './durable.mjs';
import { figuresIn } from './figures.mjs';

// This file's text, line endings cut to \n: a phrase changes only with it. Toolset version 4's hash covers it too.
export const RENDER_VERSION = sha256(readFileSync(new URL(import.meta.url), 'utf8').replace(/\r\n/g, '\n')).slice(0, 12);
export const UNCERTAIN = 'a figure code could not confirm from the records';
export const UNCHECKED = ' (unchecked)';
const PLACEHOLDER = /\{(c[1-9]\d?)\}/g;

const NOUN = { deliveries: 'webhook deliveries', delivered_first_try: 'webhook deliveries that succeeded first try',
  delivered_after_retries: 'webhook deliveries that succeeded after retries', not_delivered: 'webhook deliveries that never succeeded' };
const LABEL = { orders: v => `${v} orders`, woocommerce_status: v => `store status ${v}`, razorpay_status: v => `Razorpay status ${v}`,
  status: v => `status ${v}`, method: v => `method ${v}`, authorized_after: v => `authorized after ${v}`, event: v => `event ${v}` };
// What was summed, with every filter it kept: "revenue (store status processing, Razorpay status captured)".
const metric = ({ measure, unit }, filters, tool) => {
  let noun = NOUN[measure] ?? unit;
  if (measure === 'inr') {
    const rows = Object.fromEntries(filters.map(({ key, value }) => [key, value]));
    if (rows.razorpay_status === 'captured' || rows.status === 'captured' || rows.orders === 'paid') noun = 'revenue';
    else if (tool === 'late_authorizations') noun = 'authorized payment amount';
    else noun = tool === 'payment_outcomes' ? 'payment amount' : 'order value';
  }
  const kept = filters.map(({ key, value }) => LABEL[key]?.(value) ?? `${key.replace(/_/g, ' ')} ${value}`);
  return `${noun}${kept.length ? ` (${kept.join(', ')})` : ''}`;
};

// a / b rounded half up, both non-negative integers: no binary fraction ever decides a digit.
const roundDiv = (a, b) => Math.floor((2 * a + b) / (2 * b));
// An integer count of 10^-decimals units, written with that many decimals.
const fixed = (units, decimals) => {
  const s = String(units).padStart(decimals + 1, '0');
  return decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
};
// Indian grouping: 4,73,479.
const grouped = digits => (digits.length <= 3 ? digits : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${digits.slice(-3)}`);
// Money is integer paise; written in rupees at `decimals` places, rounded half up.
export const rupees = (paise, decimals = 2) => {
  const [whole, part] = fixed(roundDiv(paise, 10 ** (2 - decimals)), decimals).split('.');
  return `₹${grouped(whole)}${part ? `.${part}` : ''}`;
};
const amount = (measure, n, decimals) => (measure === 'inr' ? rupees(n, decimals) : grouped(String(n)));
// part / whole as a percent at `decimals` places, from integers alone.
const percentOf = (part, whole, decimals) => fixed(roundDiv(part * 100 * 10 ** decimals, whole), decimals);
const when = ({ from, to }) => `between ${from.replace(/:00$/, '')} and ${to.replace(/:00$/, '')} IST`;

// One resolved claim (e1/claims.mjs resolveClaim) and the claim as propose took it, as the phrase code writes.
export function phraseOf(r, claim) {
  const what = metric(r, claim.filters, claim.source?.tool);
  if (r.operation === 'value') return `${what} came to ${amount(r.measure, r.current, r.precision)} ${when(r.bounds)}`;
  if (r.operation === 'share') {
    return `${what} was ${percentOf(r.current, r.whole, r.precision)}% of ${metric(r, claim.whole, claim.source?.tool)} ${when(r.bounds)}`;
  }
  // A change: checks.mjs sets week_before at the window less exactly 7 days.
  const step = percentOf(Math.abs(r.current - r.baseline), r.baseline, r.precision);
  const size = Number(step) === 0 ? `less than ${fixed(1, r.precision)}` : step;
  const moved = r.current === r.baseline ? 'held level' : `${r.current < r.baseline ? 'fell' : 'rose'} ${size}%`;
  return `${what} ${moved} ${when(r.bounds)}, to ${amount(r.measure, r.current, 2)} from ${amount(r.measure, r.baseline, 2)} in the same hours a week earlier`;
}

// The figures the model typed in one text: numbers and percents, each with where it sits. A store reference's digits
// (order:123, #670) name a record, not a measure, and so are not figures. figuresIn reads "2,000," with the comma that
// ends the clause, so the comma is cut: the mark goes on the figure, never after the comma on the next words.
const typed = (text, where) => figuresIn(text, where)
  .filter(f => ['number', 'percent'].includes(f.kind) && !/(?:\b(?:order|issue|deploy):|#)$/.test(text.slice(0, f.at)))
  .map(f => ({ where, at: f.at, text: f.text.replace(/,+$/, '') }));

// The proposal as code writes it, from the one propose took (after any shortening) and its claims resolved in order.
// Returns { proposal, rendering }: `proposal` is propose's arguments with each text rendered; `rendering` keeps the
// version, the model's texts, each claim's phrase, the placeholders no claim names, the claims no text uses, and every
// figure the model typed, which is marked unchecked in the text.
export function renderProposal(args, resolved) {
  // An id's phrase is its claim that resolved, else uncertain. The resolver resolves at most one claim an id, the
  // first well-formed one, so a malformed claim before it never hides it.
  const byId = new Map(args.claims.map(c => [c.id, UNCERTAIN]));
  args.claims.forEach((claim, i) => { if (resolved[i]?.ok && byId.get(claim.id) === UNCERTAIN) byId.set(claim.id, phraseOf(resolved[i], claim)); });
  const used = new Set(), unknown = new Set(), unbacked = [];
  const render = (text, where) => {
    if (text === null) return null;
    const marks = typed(text, where);
    unbacked.push(...marks);
    // Marks go in from the end, so each earlier position still holds; placeholders are replaced after, so code's own
    // figures are never marked.
    const marked = marks.reduceRight((t, f) => `${t.slice(0, f.at + f.text.length)}${UNCHECKED}${t.slice(f.at + f.text.length)}`, text);
    return marked.replace(PLACEHOLDER, (_, id, at, whole) => {
      const phrase = byId.has(id) ? byId.get(id) : UNCERTAIN;
      (byId.has(id) ? used : unknown).add(id);
      // A phrase that opens a sentence opens with a capital.
      return /(?:^|[.!?]\s+)$/.test(whole.slice(0, at)) ? phrase[0].toUpperCase() + phrase.slice(1) : phrase;
    });
  };
  const proposal = { ...args, summary: render(args.summary, 'summary'), cause_note: render(args.cause_note, 'cause_note'),
    side_findings: args.side_findings.map((s, i) => ({ ...s, summary: render(s.summary, `side_findings[${i}]`) })) };
  return { proposal, rendering: { version: RENDER_VERSION,
    texts: { summary: args.summary, cause_note: args.cause_note, side_findings: args.side_findings.map(s => s.summary) },
    phrases: [...byId].map(([id, text]) => ({ id, text })),
    unknown: [...unknown], unused: [...byId.keys()].filter(id => !used.has(id)), unbacked } };
}
