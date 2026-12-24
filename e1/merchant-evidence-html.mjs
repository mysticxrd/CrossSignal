// Read-only display of prepared evidence (e1/merchant-evidence.mjs). No links, controls or judgments, so any page can
// place it: the host owns the navigation. Every value is escaped here.
import { rupees } from './render.mjs';
import { escapeHtml as h } from './view-html.mjs';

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

export const recordHtml = record => `<article class="evidence-record"><h3>${h(KIND[record.kind])} ${h(record.id)}</h3>
<p class="muted">Recorded by ${h(record.source)}</p>
${record.uncertain ? '<p>Relationship uncertain: its identifiers point to more than one record.</p>' : ''}
${record.observations.map(observation).join('')}
${record.related.length ? `<p>Related records</p><ul>${record.related.map(r =>
    `<li>${h(r.id)}${r.uncertain ? ' · Relationship uncertain' : ''}</li>`).join('')}</ul>` : ''}</article>`;

const STATE = { found: 'Record located', no_payments: 'Looked up: this order has no payments', missing: 'Record could not be located',
  unavailable: 'Record unavailable: a lookup that could have held it gave no usable answer' };
const located = c => `${h(STATE[c.state])}${c.named_by.length ? ` · named by ${h(c.named_by.join(', '))}` : ''}`;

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
${evidence.records.filter(isCited).map(recordHtml).join('\n')}</section>${
    others.length ? `\n<section aria-label="Uncited records"><h2>Named in the text, not cited</h2>${others.map(recordHtml).join('\n')}</section>` : ''}`;
}

const MEANING = { recorded: 'A system returned this during the investigation. That does not verify the explanation.',
  calculated: 'Code worked this out from a report the investigation read. It does not show what caused it.',
  inferred: "This is the investigation's own explanation. No code verified it, whatever records it cites.",
  unchecked: 'The investigation typed this figure itself. No code backs it.', unknown: 'The evidence for this is missing.' };
const REPORT = { store_revenue: 'store revenue', payment_outcomes: 'payment outcomes', compare_records: 'store and Razorpay comparison',
  late_authorizations: 'late authorizations', webhook_delivery_stats: 'webhook delivery' };
const PLACE = { cause: 'Cause named', summary: 'Main explanation', cause_note: 'Note on the cause' };
const place = where => PLACE[where] ?? `Side finding ${where.slice(13)}`;

function title({ id, kind, ref, text }) {
  if (kind === 'record') return ref;
  if (kind === 'figure') return text ?? 'A figure code could not confirm from the records';
  return text === null ? place(id) : `${place(id)}: ${text}`;
}

// Citations beside a claim that is not itself a record. They were made for the whole investigation or one side
// finding, so they are called context, and every one without a record is counted and named.
function contextHtml(evidence, { kind, label: made, context }) {
  const cited = context.map(i => evidence.citations[i]), gone = cited.filter(c => ['missing', 'unavailable'].includes(c.state));
  const shownRecords = kind === 'explanation' ? evidence.records.filter(r => cited.some(c => [...c.records, ...c.named_by].includes(r.id))) : [];
  return `<h3>Investigation context</h3>
${cited.length ? `<p class="muted">The investigation cited these records without saying which statement each one supports.</p>
<ul>${cited.map(c => `<li>${h(c.ref)} · ${located(c)} · cited for ${c.side_finding === null ? 'the whole investigation' : `side finding ${c.side_finding + 1}`}</li>`).join('')}</ul>`
    : `<p>${made === 'calculated' ? 'No individual record was cited beside this figure.' : 'Missing evidence: no record was cited.'}</p>`}
${gone.length ? `<p>Missing evidence: ${gone.length} of ${cited.length} citations have no record to show (${h(gone.map(c => c.ref).join(', '))}).</p>` : ''}
${shownRecords.map(recordHtml).join('\n')}`;
}

// The evidence for the one claim a reader selected, by its id in `evidence.claims`.
export function claimHtml(evidence, id) {
  if (evidence.status !== 'ready') return evidenceHtml(evidence);
  const claim = evidence.claims.find(c => c.id === id);
  if (!claim) return '<p>That claim is not part of this investigation.</p>';
  const { kind, label: made, within } = claim, isRecord = kind === 'record';
  const records = isRecord ? evidence.records.filter(r => [...claim.records, ...claim.named_by].includes(r.id)) : [];
  return `<section aria-label="Evidence for the selected claim"><h2>${h(title(claim))}</h2>
<p><strong>${h(made[0].toUpperCase() + made.slice(1))}</strong> · ${h(MEANING[made])}</p>
${kind === 'explanation' || !within.length ? '' : `<p class="muted">Appears in: ${h(within.map(place).join(', '))}</p>`}
${claim.report ? `<p>Read from the ${h(REPORT[claim.report])} report.</p>` : ''}
${isRecord ? `<p>${located(claim)}</p>${claim.cited ? '' : '<p>Named in the text, but not cited as evidence.</p>'}
${records.map(recordHtml).join('\n')}` : contextHtml(evidence, claim)}</section>`;
}
