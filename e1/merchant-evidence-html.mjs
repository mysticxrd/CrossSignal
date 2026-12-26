// Read-only display of prepared evidence (e1/merchant-evidence.mjs). No controls or judgments, so any page can place
// it. Navigation is the caller's: `link(claimId, text)` writes a reference to another record, plain text unless given.
// Every value is escaped here.
import { escapeHtml as h } from './view-html.mjs';

// Written as e1/render.mjs writes rupees. That file reads itself from disk as it loads, and a deployed page has no disk.
export const rupees = paise => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const KIND = { payment: 'Payment', refund: 'Refund', webhook: 'Webhook delivery', order: 'Order', message: 'Message',
  deploy: 'Deploy', issue: 'Plugin issue', traffic_day: 'Store traffic' };
const LABEL = { amount_paise: 'Amount', refunded_paise: 'Refunded', purchase_paise: 'Purchase revenue', razorpay_order: 'Razorpay order',
  about: 'About', created_at: 'Created', paid_at: 'Paid', changed_at: 'Last changed', closed_at: 'Closed', last_attempt_at: 'Last attempt' };
const HIDDEN = { billing: 'customer details', notes: 'order notes', email: 'email', phone: 'phone', text: 'message text',
  creator: 'staff account', description: 'deploy note', title: 'issue title', body: 'issue text' };
const plain = name => name.replaceAll('_', ' ');
const label = name => LABEL[name] ?? plain(name)[0].toUpperCase() + plain(name).slice(1);
const names = list => list.map(name => HIDDEN[name] ?? plain(label(name)).toLowerCase()).join(', ');

function shown(name, value, currency) {
  if (value === null) return 'None recorded';
  // An amount in another currency, or in one the source did not name, is never given a rupee sign.
  if (name.endsWith('_paise')) return currency === 'INR' ? rupees(value) : `${(value / 100).toFixed(2)}${currency ? ` ${currency}` : ', currency not recorded'}`;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return name.endsWith('_at') ? `${value} IST` : String(value);
}

const observation = ({ at, fields, unreadable, withheld }) => `<div class="observation">
<p class="muted">${at ? `Observed ${h(at)} IST` : 'Observation time unavailable'}</p>
<dl>${Object.entries(fields).filter(([name]) => name !== 'currency').map(([name, value]) =>
    `<dt>${h(label(name))}</dt><dd>${h(shown(name, value, fields.currency))}</dd>`).join('')}</dl>
${unreadable.length ? `<p>Could not be read: ${h(names(unreadable))}</p>` : ''}${withheld.length ? `<p class="muted">Not shown: ${h(names(withheld))}</p>` : ''}</div>`;

const still = (_, text) => h(text);

export const recordHtml = (record, link = still) => `<article class="evidence-record"><h3>${h(KIND[record.kind])} ${h(record.id)}</h3>
<p class="muted">Recorded by ${h(record.source)}</p>
${record.uncertain ? '<p>Relationship uncertain: its identifiers point to more than one record.</p>' : ''}
${record.observations.map(observation).join('')}
${record.related.length ? `<p>Related records</p><ul>${record.related.map(r =>
    `<li>${link(`record:${r.id}`, r.id)}${r.uncertain ? ' · Relationship uncertain' : ''}</li>`).join('')}</ul>` : ''}</article>`;

const STATE = { found: 'Record located', no_payments: 'Looked up: this order has no payments', missing: 'Record could not be located',
  unavailable: 'Record unavailable: a lookup that could have held it gave no usable answer' };
const located = (c, link = still) => `${h(STATE[c.state])}${c.named_by.length ? ` · named by ${c.named_by.map(id => link(`record:${id}`, id)).join(', ')}` : ''}`;

export function evidenceHtml(evidence) {
  if (evidence.status === 'no_proposal') return '<p>This investigation ended without a proposal.</p>';
  if (evidence.status !== 'ready') return '<p>Evidence withheld</p>';
  // A record the text only names is kept apart, unless it belongs with a cited one.
  const cited = new Set(evidence.citations.flatMap(c => [...c.records, ...c.named_by]));
  const isCited = r => cited.has(r.id) || r.related.some(({ id }) => cited.has(id)), others = evidence.records.filter(r => !isCited(r));
  return `<section aria-label="Cited evidence"><h2>Cited records</h2>
<p class="muted">The investigation named these records. That does not verify its explanation.</p>
${evidence.citations.length ? `<ul>${evidence.citations.map(c => `<li>${h(c.ref)} · ${located(c)} · ${
    c.side_finding === null ? 'whole investigation' : `side finding ${c.side_finding + 1}`}</li>`).join('')}</ul>` : '<p>No records were cited.</p>'}
${evidence.records.filter(isCited).map(r => recordHtml(r)).join('\n')}</section>${
    others.length ? `\n<section aria-label="Uncited records"><h2>Named in the text, not cited</h2>${others.map(r => recordHtml(r)).join('\n')}</section>` : ''}`;
}

const MEANING = { recorded: 'A system returned this during the investigation. That does not verify the explanation.',
  calculated: 'Code worked this out from a report the investigation read. It does not show what caused it.',
  inferred: "This is the investigation's own explanation. No code verified it, whatever records it cites.",
  unchecked: 'The investigation typed this figure itself. No code backs it.', unknown: 'The evidence for this is missing.' };
const REPORT = { store_revenue: 'store revenue', payment_outcomes: 'payment outcomes', compare_records: 'store and Razorpay comparison',
  late_authorizations: 'late authorizations', webhook_delivery_stats: 'webhook delivery' };
const PLACE = { cause: 'Cause named', summary: 'Main explanation', cause_note: 'Note on the cause' };
const place = where => PLACE[where] ?? `Side finding ${where.slice(13)}`;

const WHY = { not_defined: 'The text points to a figure the investigation never defined.',
  not_read: 'The investigation never read the report this figure names.',
  not_started: 'The report covers a period that had not started, so nothing in it had happened yet. That is not a zero.',
  no_answer: 'The report gave no usable answer.', no_history: 'The report has no week before. That history is missing, not zero.',
  zero_before: 'The week before came to zero, so there is no percentage change to give.',
  zero_whole: 'The wider total is zero, so there is no share to give.', no_row: 'No row in the report matches what the investigation asked for.',
  not_usable: 'The investigation asked for this figure in a way the report cannot answer.' };
const MEASURE = { inr: 'Rupees', delivered_first_try: 'Deliveries that succeeded first try',
  delivered_after_retries: 'Deliveries that succeeded after retries', not_delivered: 'Deliveries that never succeeded' };
const KEY = { woocommerce_status: 'store status' };
const group = pairs => pairs.map(({ key, value }) => `${KEY[key] ?? plain(key)} ${value ?? '(not shown)'}`).join(', ') || 'every row';
const span = ({ from, to }) => from && to ? `${from} to ${to} IST` : 'No record';

// The periods, rows, filters and sum behind one figure. The result is read from the phrase code wrote, so it is rounded once.
function workingHtml({ text, why, working: w }) {
  const amount = v => v ?? 'No record';
  const compared = w.operation === 'change', [now, before] = w.totals, [first] = w.periods;
  const comparison = compared && w.has_history ? `${span(w.periods[1])}, the same hours a week earlier`
    : w.has_history ? 'Nothing: this figure covers one period' : 'Nothing: the report has no week before. That history is missing, not zero';
  const facts = [[first.name === 'window' ? 'Period' : 'Period (the week before)', span(first)], ['Compared with', comparison],
    ['Counted as of', w.as_of ? `${w.as_of} IST` : 'Not recorded'], ['Unit', MEASURE[w.measure] ?? label(w.unit)], ['Rows counted', group(w.filters)],
    ...(w.whole ? [['Share of', group(w.whole)]] : [])];
  const line = (name, values, tag) => `<tr><th scope="row">${h(name)}</th>${values.map(v => `<td>${h(amount(v))}</td>`).join('')}${tag}</tr>`;
  const mark = yes => w.whole ? `<td>${yes ? 'Yes' : 'No'}</td>` : '';
  const result = text && /held level|(?:(?:fell|rose) (?:less than )?)?[\d.]+%|(?<=came to )\S+/.exec(text)?.[0];
  const sum = compared ? `(${amount(now)} − ${amount(before)}) ÷ ${amount(before)}: ${result}`
    : w.whole ? `${amount(now)} ÷ ${amount(w.whole_totals[0])}: ${result}` : `The counted rows add up to ${amount(now)}${result === now ? '' : `, written as ${result}`}`;
  return `<h3>How it was worked out</h3>
<dl>${facts.map(([name, value]) => `<dt>${h(name)}</dt><dd>${h(value)}</dd>`).join('')}</dl>
${w.cut_off ? `<p>Incomplete period: the report was asked for records up to ${h(w.asked_to)} IST but was run before then, so it stops early.${
    w.has_history && w.periods.some(p => p.name === 'week_before') ? ' The week before stops at the same hour.' : ''}</p>` : ''}
<table><caption>Rows from the report</caption><thead><tr><th scope="col">Group</th>${w.periods.map(p =>
    `<th scope="col">${p.name === 'window' ? 'This period' : 'Week before'}</th>`).join('')}${w.whole ? '<th scope="col">Counted</th>' : ''}</tr></thead>
<tbody>${w.rows.map(r => line(group(r.group), r.values, mark(r.counted))).join('')}</tbody>
<tfoot>${line('Total counted', w.totals, mark(true))}${w.whole ? line('Total of all rows shown', w.whole_totals, '<td></td>') : ''}</tfoot></table>
${w.left_out ? `<p class="muted">Other rows in this report, not used: ${w.left_out}</p>` : ''}
${why ? '' : `<p>Calculation: ${h(sum)}</p>`}`;
}

function title({ id, kind, ref, text }) {
  if (kind === 'record') return ref;
  if (kind === 'figure') return text ?? 'A figure code could not confirm from the records';
  return text === null ? place(id) : `${place(id)}: ${text}`;
}

// Citations beside a claim that is not itself a record. They were made for the whole investigation or one side
// finding, so they are called context, and every one without a record is counted and named.
function contextHtml(evidence, { kind, label: made, context }, link) {
  const cited = context.map(i => evidence.citations[i]), gone = cited.filter(c => ['missing', 'unavailable'].includes(c.state));
  const shownRecords = kind === 'explanation' ? evidence.records.filter(r => cited.some(c => [...c.records, ...c.named_by].includes(r.id))) : [];
  return `<h3>Investigation context</h3>
${cited.length ? `<p class="muted">The investigation cited these records without saying which statement each one supports.</p>
<ul>${cited.map(c => `<li>${link(`record:${c.ref}`, c.ref)} · ${located(c, link)} · cited for ${c.side_finding === null ? 'the whole investigation' : `side finding ${c.side_finding + 1}`}</li>`).join('')}</ul>`
    : `<p>${made === 'calculated' ? 'No individual record was cited beside this figure.' : 'Missing evidence: no record was cited.'}</p>`}
${gone.length ? `<p>Missing evidence: ${gone.length} of ${cited.length} citations have no record to show (${h(gone.map(c => c.ref).join(', '))}).</p>` : ''}
${shownRecords.map(r => recordHtml(r, link)).join('\n')}`;
}

// A record no citation or text names is here only because its identifiers tie it to one that is.
const linked = (evidence, id) => evidence.records.filter(r => `record:${r.id}` === id).map(r => (
  { id, kind: 'record', label: 'recorded', ref: r.id, linked: true, within: [], state: 'found', records: [r.id], named_by: [] }))[0];

// The evidence for the one claim a reader selected, by its id in `evidence.claims`, or `record:<id>` for any record.
export function claimHtml(evidence, id, link = still) {
  if (evidence.status !== 'ready') return evidenceHtml(evidence);
  const claim = evidence.claims.find(c => c.id === id) ?? linked(evidence, id);
  if (!claim) return '<p>That claim is not part of this investigation.</p>';
  const { kind, label: made, within } = claim, isRecord = kind === 'record';
  const meaning = claim.why ? `Code could not work this figure out. ${WHY[claim.why]}` : MEANING[made];
  const records = isRecord ? evidence.records.filter(r => [...claim.records, ...claim.named_by].includes(r.id)) : [];
  return `<section aria-label="Evidence for the selected claim"><h2>${h(title(claim))}</h2>
<p><strong>${h(made[0].toUpperCase() + made.slice(1))}</strong> · ${h(meaning)}</p>
${kind === 'explanation' || !within.length ? '' : `<p class="muted">Appears in: ${h(within.map(place).join(', '))}</p>`}
${claim.report ? `<p>Read from the ${h(REPORT[claim.report])} report.</p>` : ''}
${claim.working ? workingHtml(claim) : ''}
${isRecord ? `<p>${located(claim, link)}</p>${claim.cited ? '' : `<p>${claim.linked ? 'Not cited, and not named by its full ID in the text. It is shown because identifiers connect it to a record that was.' : 'Named in the text, but not cited as evidence.'}</p>`}
${records.map(r => recordHtml(r, link)).join('\n')}` : contextHtml(evidence, claim, link)}</section>`;
}
