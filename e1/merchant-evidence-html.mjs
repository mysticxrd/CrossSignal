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

const STATE = { found: 'Record located', no_payments: 'Looked up: this order has no payments', missing: 'Cited record could not be located',
  unavailable: 'Record unavailable: a lookup that could have held it gave no usable answer' };

export function evidenceHtml(evidence) {
  if (evidence.status === 'no_proposal') return '<p>This investigation ended without a proposal.</p>';
  if (evidence.status !== 'ready') return '<p>Evidence withheld</p>';
  return `<section aria-label="Cited evidence"><h2>Cited records</h2>
<p class="muted">The investigation named these records. That does not verify its explanation.</p>
${evidence.citations.length ? `<ul>${evidence.citations.map(c => `<li>${h(c.ref)} · ${h(STATE[c.state])}${
    c.named_by.length ? ` · named by ${h(c.named_by.join(', '))}` : ''} · ${
    c.side_finding === null ? 'whole investigation' : `side finding ${c.side_finding + 1}`}</li>`).join('')}</ul>` : '<p>No records were cited.</p>'}
${evidence.records.map(recordHtml).join('\n')}</section>`;
}
