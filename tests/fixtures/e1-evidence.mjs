// A fictional investigation: written by hand for the evidence explorer, from no recorded run. Each call is
// { tool, args, result } answered at `at`, or { envelope } for any other reply, { outcome: false } for none.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderProposal } from '../../e1/render.mjs';
import { closeNotRun, createRunLog, sha256 } from '../../e1/run-log.mjs';
import { resolveProposalClaims } from '../../e1/toolset-v4.mjs';

const id = (prefix, letter) => prefix + '_' + letter.repeat(14);
export const PAY = id('pay', 'a'), PAY2 = id('pay', 'b'), RAZORPAY_ORDER = id('order', 'c'), REFUND = id('rfnd', 'd');
export const EVENT = id('evt', 'e'), MESSAGE = id('msg', 'f');
export const PRIVATE = ['Zenobia', 'Quillfeather', 'Peregrine', 'zenobia.q@example.org', '9876501234', 'ops-marlow', 'Ring my neighbour',
  'PRIVATE-REASONING', 'PRIVATE-GRADE', 'PRIVATE-APPROVER', 'fictional-run', 'fictional-batch'];

const contact = { email: 'zenobia.q@example.org', phone: '9876501234' };
export const payment = (over = {}) => ({ id: PAY, entity: 'payment', amount: 129900, currency: 'INR', status: 'captured',
  order_id: RAZORPAY_ORDER, method: 'upi', amount_refunded: 0, captured: true, created_at: 1796370300, ...over });
export const order = (over = {}) => ({ id: 41, status: 'pending', currency: 'INR', total: '1299.00', date_created: '2026-12-04T13:14:00',
  date_paid: null, payment_method: 'razorpay', transaction_id: '',
  billing: { first_name: 'Zenobia', last_name: 'Quillfeather', ...contact }, ...over });
export const linkNote = { author: 'system', customer_note: false, note: 'Razorpay OrderId: ' + RAZORPAY_ORDER };

export const CALLS = [
  { tool: 'fetch_all_payments', args: { from: 1, to: 2, cursor: null }, result: { items: [payment({ status: 'authorized', captured: false })] }, at: '2026-12-04 13:30:00' },
  { tool: 'fetch_payment', args: { payment_id: PAY }, result: payment(), at: '2026-12-04 14:00:00' },
  { tool: 'wc_get_order', args: { order_id: 41 }, result: { order: order(), notes: [linkNote, { author: 'system', customer_note: false, note: 'Call Zenobia' }] }, at: '2026-12-04 14:00:00' },
  { tool: 'list_messages', args: { from: 1, to: 2, cursor: null, order_id: null, email: null }, at: '2026-12-04 14:00:00',
    result: { items: [{ id: MESSAGE, created_at: 1796371200, ...contact, text: 'Ring my neighbour', order_ref: '41' }] } },
  { tool: 'list_deploys', args: { cursor: null }, at: '2026-12-04 14:00:00', result: [
    { id: 7, description: 'Update woo-razorpay from 4.8.7 to 4.8.8', creator: { login: 'ops-marlow', type: 'User' }, created_at: '2026-12-04T04:30:00Z' },
    { id: 8, description: 'Hotfix asked for by Peregrine', creator: { login: 'ops-marlow', type: 'User' }, created_at: '2026-12-04T05:30:00Z' }] },
];

// A payment outcomes report, and a claim on it in the shape propose takes.
const outcome = (status, now, before) => ({ method: 'upi', status, window: { count: now, inr: now * 100 }, week_before: { count: before, inr: before * 100 } });
export const REPORT = { tool: 'payment_outcomes', args: { from: 1796286600, to: 1796373000 }, at: '2026-12-04 14:00:00', result: {
  window: { from: '2026-12-03 14:00:00', to: '2026-12-04 14:00:00' }, week_before: { from: '2026-11-26 14:00:00', to: '2026-11-27 14:00:00' },
  rows: [outcome('captured', 60, 100), outcome('failed', 30, 5)] } };
export const claim = (id, status = 'captured', over = {}) => ({ id, measure: 'count', unit: 'payments', source: { tool: REPORT.tool, ...REPORT.args },
  filters: [{ key: 'status', value: status }], period: 'window', operation: 'change', whole: null, precision: 0, ...over });

// `side` holds each side finding's citations, or { summary, evidence_ids }. `claims` makes a version 4 proposal,
// written by code as the loop writes it; `tamper` edits what the log then records.
export function investigation(t, { calls = CALLS, cite = [PAY, 'order:41', 'deploy:7', 'deploy:8'], side = [], propose = true,
  summary = 'A fictional explanation', cause = 'bad_deploy', cause_note = null, claims, tamper = made => made } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'e1-evidence-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'run.jsonl'), run_id = 'fictional-run';
  const log = createRunLog(path, { run_id, batch: 'fictional-batch', case_id: 'dev-01', world: 'simulated' });
  const send = log.append('send_intent', { turn: 1 });
  log.append('send_outcome', { intent: send.seq, response: { reasoning_content: 'PRIVATE-REASONING' } });
  for (const { tool, args, result, at, envelope, ran = true, outcome = true } of calls) {
    const call = log.append('call_intent', { turn: 1, tool, arguments: JSON.stringify(args) });
    const text = JSON.stringify(envelope ?? { result, note: 'n', as_of: at });
    if (outcome) log.append('call_outcome', { intent: call.seq, ran, shown: true, result: text, result_sha256: sha256(text) });
  }
  if (propose) {
    const asked = { cause, cause_note, summary, evidence_ids: cite, ...(claims && { claims }),
      side_findings: side.map(s => Array.isArray(s) ? { summary: 's', evidence_ids: s } : s) };
    const shown = calls.map(c => ({ tool: c.tool, arguments: JSON.stringify(c.args), text: JSON.stringify(c.envelope ?? { result: c.result, note: 'n', as_of: c.at }) }));
    const resolved = claims && resolveProposalClaims(claims, shown), made = claims && renderProposal(asked, resolved);
    const { final, ...written } = tamper({ final: made ? made.proposal : asked, ...(made && { claims: resolved, rendering: made.rendering }) });
    const call = log.append('call_intent', { turn: 2, tool: 'propose', arguments: JSON.stringify(final) });
    log.append('proposal', { turn: 2, intent: call.seq, arguments: final, ...written });
    log.append('priced_proposal', { grade: 'PRIVATE-GRADE' });
    log.append('decision', { approved: false, approver: 'PRIVATE-APPROVER' });
  }
  closeNotRun(log, 'crashed');
  return { path, run_id, head: log.head };
}
