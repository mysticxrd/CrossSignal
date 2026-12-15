// Temporary writer for the independent reader test. Only the event layout and
// simulated price and outcome come from the checked-in fictional proposal.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { batchPin, batchRunId, harnessVersion } from '../../e1/batch.mjs';
import { canonicalJson } from '../../e1/canonical.mjs';
import { PROMPT_V3 as system, toolsetOf } from '../../e1/prompt.mjs';
import { e1Request } from '../../e1/request.mjs';
import { sha256, verifyChain, ZERO } from '../../e1/run-log.mjs';

const template = file => verifyChain(readFileSync(new URL('./e1-runlogs/v1/' + file + '.jsonl', import.meta.url), 'utf8')).events;
const proposed = template('proposed'), noAction = template('no-action');
const batch = 'fictional-audit', card = { model: 'fictional-reader-test' }, harness = harnessVersion({ system });
const cases = Array.from({ length: 16 }, (_, i) => ({ id: 'dev-' + String(i + 1).padStart(2, '0') }));
const pin = batchPin({ batch, harness, system, cases, repeats: 3, card, worldVersion: proposed[0].world_version });
const digest = value => sha256(canonicalJson(value));
const tools = toolsetOf(system).toolset.definitions.map(({ name, description, schema }) =>
  ({ type: 'function', function: { name, description, strict: true, parameters: schema } }));
const trigger = { alert: 'store_revenue_dip', now: '2026-12-04 14:00:00' };
const first = e1Request({ card, system, tools, trigger, history: [] });

function send(event, body, forced) {
  const bytes = JSON.stringify(body);
  Object.assign(event, { forced, new_messages: body.messages.slice(forced ? 2 : 1),
    request_sha256: sha256(bytes), request_bytes: Buffer.byteLength(bytes) });
}

function write(folder, caseId, repeat, n) {
  const run_id = batchRunId({ batch, caseId, repeat, harness });
  const events = structuredClone(proposed);
  Object.assign(events[0], { batch, case_id: caseId, repeat, run_id, harness_version: harness, batch_sha256: digest(pin) });
  const tool = 'wc_list_orders', args = JSON.stringify({ after: '2026-12-04T13:00:00', before: '2026-12-04T14:00:00',
    cursor: null });
  const payment = 'pay_' + String(n).padStart(14, 'A');
  const email = 'reader' + n + '@example.org';
  const result = JSON.stringify({ result: [{ id: 12136, transaction_id: payment, date_created: '2026-12-04T13:15:00',
    billing: { email }, total: '250.00' }], note: '₹ · page ' + n });
  const message = { role: 'assistant', content: null, tool_calls: [
    { id: 'call_1_0', type: 'function', function: { name: tool, arguments: args } }] };
  send(events[1], first, false);
  events[3].response.model = card.model;
  events[3].response.choices[0].message = { ...message, reasoning_content: 'PRIVATE-SCRATCH-' + n };
  Object.assign(events[4], { tool, arguments: args });
  Object.assign(events[5], { result, result_sha256: sha256(result), latency_ms: n });
  const history = [message, { role: 'tool', tool_call_id: 'call_1_0', content: result }];
  const second = e1Request({ card, system, tools: tools.slice(-1), trigger, history,
    toolChoice: { type: 'function', function: { name: 'propose' } } });
  send(events[6], second, true);
  events[8].response.model = card.model;
  const proposal = events[11].arguments;
  proposal.summary = 'Fictional review ' + n;
  proposal.evidence_ids = [payment, 'order:12138'];
  events[8].response.choices[0].message.tool_calls[0].function.arguments = events[9].arguments = JSON.stringify(proposal);
  const { seq, prev, type, ...price } = events[12];
  price.proposal = proposal;
  price.proposal_hash = digest(proposal);
  events[12] = { ...price, seq, prev, type };
  const approval = events[13].approval;
  Object.assign(approval, { run_id, case_id: caseId, harness_version: harness,
    proposal_hash: price.proposal_hash, priced_hash: digest(price) });
  if (n === 48) {
    events[8].response.choices[0].finish_reason = 'stop';
    events[8].response.choices[0].message = { role: 'assistant', content: 'No change proposed.' };
    events.splice(9, events.length - 9, ...noAction.slice(-2));
  }
  let head = ZERO;
  const lines = events.map((event, index) => {
    if (event.type === 'decision') approval.log_head = head;
    const line = canonicalJson({ ...event, seq: index, prev: head });
    head = sha256(line);
    return line;
  });
  const path = join(folder, run_id + '.jsonl');
  writeFileSync(path, lines.join('\n') + '\n');
  return { path, head, n, payment, first, second, result, email };
}

export function auditQueue(folder) {
  mkdirSync(folder);
  writeFileSync(join(folder, 'batch.json'), JSON.stringify(pin));
  return cases.flatMap(({ id }, i) => [1, 2, 3].map(repeat => write(folder, id, repeat, i * 3 + repeat)));
}
