// A provider response can contain private reasoning, echoed prompts and other debug data.
// Select only the public message shape and numeric token counts before discovery masking.
import { escapeHtml as h } from './view-html.mjs';

const text = value => typeof value === 'string' || value === null ? value : undefined;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function message(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { unsupported: true };
  return {
    role: text(m.role), content: text(m.content), refusal: text(m.refusal), tool_call_id: text(m.tool_call_id),
    unsupported: (m.content != null && typeof m.content !== 'string')
      || (m.tool_calls != null && !Array.isArray(m.tool_calls)) || undefined,
    tool_calls: Array.isArray(m.tool_calls) ? m.tool_calls.map(c => ({
      id: text(c?.id), type: text(c?.type),
      function: { name: text(c?.function?.name), arguments: text(c?.function?.arguments) },
    })) : undefined,
  };
}

export function recordedInput(intent, verified) {
  return {
    request_sha256: intent.request_sha256, request_bytes: intent.request_bytes, start_ms: intent.t_ms,
    // An unavailable display of a verified request failed the privacy check. Never fall back to its raw delta.
    additions: verified || intent.new_messages == null ? undefined
      : Array.isArray(intent.new_messages) ? intent.new_messages.map(message) : [{ unsupported: true }],
  };
}

function recognizedReply(m) {
  if (m.content != null && typeof m.content !== 'string') return false;
  if (m.refusal != null && typeof m.refusal !== 'string') return false;
  if (m.tool_calls != null) {
    if (!Array.isArray(m.tool_calls) || !m.tool_calls.every(call =>
      typeof call?.function?.name === 'string' && typeof call.function.arguments === 'string')) return false;
    if (m.tool_calls.length) return true;
  }
  return typeof m.content === 'string' || typeof m.refusal === 'string';
}

// Project only availability. A token count cannot establish the presence of text.
function reasoningStatus(response) {
  if (!Array.isArray(response?.choices) || response.choices.length !== 1) return 'unknown';
  const m = response.choices[0]?.message;
  if (!m || typeof m !== 'object' || Array.isArray(m)
      || (m.role !== undefined && m.role !== 'assistant')) return 'unknown';
  const fields = [m.reasoning_content, m.reasoning];
  if (fields.some(value => typeof value === 'string' && value.length > 0)) return 'excluded';
  if (fields.some(value => value != null && typeof value !== 'string')
      || m.reasoning_details != null || response.error != null) return 'unknown';
  return recognizedReply(m) ? 'absent' : 'unknown';
}

export function recordedOutput(outcome) {
  const { response, latency_ms, backoff_ms, settled_micros, t_ms } = outcome;
  const choice = response?.choices?.[0], usage = response?.usage;
  return {
    model: text(response?.model), message: choice?.message ? message(choice.message) : undefined,
    finish_reason: text(choice?.finish_reason), latency_ms, backoff_ms, settled_micros, end_ms: t_ms,
    prompt_tokens: count(usage?.prompt_tokens), completion_tokens: count(usage?.completion_tokens),
    total_tokens: count(usage?.total_tokens), cached_tokens: count(usage?.prompt_tokens_details?.cached_tokens),
    reasoning_tokens: count(usage?.completion_tokens_details?.reasoning_tokens),
    reasoningStatus: reasoningStatus(response),
  };
}

const unavailable = '<p class="note">Unavailable</p>';
// Text nodes only. Escaping every quote in the repeated JSON more than doubles some traces.
const preText = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const block = value => value == null ? unavailable
  : '<pre tabindex="0">' + preText(typeof value === 'string' ? value : JSON.stringify(value, null, 2)) + '</pre>';
const fold = (label, body, open = false) =>
  '<details' + (open ? ' open' : '') + '><summary>' + h(label) + '</summary>' + body + '</details>';
const rows = pairs => '<dl class="inspect-values">' + pairs.map(([name, value]) =>
  '<dt>' + h(name) + '</dt><dd>' + h(value ?? 'Unavailable') + '</dd>').join('') + '</dl>';

// Format only an already masked tool payload. A lossy parse (duplicate keys, rounded numbers,
// alternate escapes) cannot be trusted to represent what the reviewer was permitted to see.
export function resultTable(text) {
  if (typeof text !== 'string') return '';
  let envelope;
  try {
    envelope = JSON.parse(text);
    if (JSON.stringify(envelope) !== text) return '';
  } catch { return ''; }
  const result = envelope && Object.hasOwn(envelope, 'result') ? envelope.result : envelope;
  const field = result && Object.hasOwn(result, 'rows') ? 'rows' : 'items';
  const records = Array.isArray(result) ? result : result?.[field];
  if (!Array.isArray(records) || !records.length || records.length > 100) return '';
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const scalar = v => v === null || typeof v !== 'object';
  const cell = v => scalar(v) || (record(v) && Object.values(v).every(scalar));
  if (!records.every(record)) return '';
  const keys = Object.keys(records[0]);
  if (!keys.length || keys.length > 16 || keys.some(k => !k.trim())
      || !records.every(row => Object.keys(row).length === keys.length
        && keys.every(k => Object.hasOwn(row, k) && cell(row[k])))) return '';
  const columns = keys.map(k => '<th scope="col">' + h(k) + '</th>').join('');
  const lines = records.map(row => '<tr>' + keys.map(k =>
    '<td>' + h(JSON.stringify(row[k])) + '</td>').join('') + '</tr>').join('');
  // Keep caveats, time bounds and pagination visible alongside the rows.
  const rest = Array.isArray(result) ? {} : { ...result };
  delete rest[field];
  const metadata = result === envelope ? rest : { ...envelope, result: rest };
  if (result !== envelope && !Object.keys(rest).length) delete metadata.result;
  return '<div class="trace-table" tabindex="0" role="region" aria-label="Tool data"><table>'
    + '<caption>Tool data · ' + records.length + (records.length === 1 ? ' row' : ' rows') + '</caption>'
    + '<thead><tr>' + columns + '</tr></thead><tbody>' + lines + '</tbody></table></div>'
    + (Object.keys(metadata).length ? block(metadata) : '');
}

const roles = new Map([['system', 'System'], ['user', 'User'], ['assistant', 'Assistant'], ['tool', 'Tool']]);

// Only role names from this fixed vocabulary become CSS classes. Earlier messages are filled
// from the masked display copy when expanded, so long histories travel over the wire once.
function messageCard(m, lazy = false) {
  const role = roles.has(m.role) ? m.role : 'unknown';
  const label = roles.get(role) ?? 'Unrecognized message';
  const { role: name, unsupported, ...fields } = m;
  const plain = role !== 'unknown' && typeof fields.content === 'string' && Object.keys(fields).length === 1;
  const value = role === 'unknown' ? { role: name, ...fields } : plain ? fields.content : fields;
  const empty = !Object.keys(fields).length && name == null;
  const table = !lazy && role === 'tool' && resultTable(m.content);
  const content = lazy ? '<pre tabindex="0">See the full request below.</pre>' : empty ? unavailable : block(value);
  return '<div class="trace-message ' + role + '"><strong>' + label + '</strong>'
    + (unsupported ? '<p>Unsupported payload. Only recognized fields are shown.</p>' : '')
    + (table ? (m.tool_call_id ? '<p>Call ID · ' + h(m.tool_call_id) + '</p>' : '')
      + table + fold('Full tool message · display copy', block(m)) : content) + '</div>';
}

function inventory({ body, context }) {
  const tools = body.tools ?? [];
  const comparison = repeated => repeated === undefined ? 'No verified comparison'
    : repeated ? 'Repeated from previous request' : 'Changed since previous request';
  const changes = Object.entries(context.changes ?? {}).filter(([, names]) => names.length)
    .map(([kind, names]) => [kind[0].toUpperCase() + kind.slice(1), names.join(', ')]);
  const label = tools.length + (tools.length === 1 ? ' tool schema' : ' tool schemas')
    + ' in request order · SHA-256 ' + context.schemaHash;
  return fold(label, block(tools))
    + '<p>' + (tools.length ? '' : 'No tools in this request. ') + comparison(context.schemasRepeated) + '</p>'
    + (changes.length ? rows(changes) : '')
    + '<h3>Tool choice · ' + comparison(context.choiceRepeated) + '</h3>'
    + (body.tool_choice === undefined ? '<p>Not specified</p>' : block(body.tool_choice));
}

function inputs(i) {
  const request = i.request, body = request?.body;
  if (!body) return request ? '<p>Verified request withheld by the privacy check.</p>'
    : '<p>Recorded additions only. Full context, schemas and settings unavailable.</p>'
      + (i.input?.additions?.map(m => messageCard(m)).join('') || unavailable);
  const { messages } = body;
  const shortening = i.purpose === 'shorten_summary';
  const split = messages.length - request.recorded.new_messages;
  const additions = messages.slice(split);
  const prior = messages.slice(2, split);
  const context = request.context ?? {};
  const system = context.systemRepeated === false ? 'System prompt · changed' : 'System prompt';
  const history = prior.length ? (context.prefixRepeated
    ? '<details data-earlier="' + prior.length + '"><summary>Earlier messages · ' + prior.length
      + '</summary>' + prior.map(m => messageCard(m, true)).join('') + '</details>'
    : fold('Earlier messages · ' + prior.length, prior.map(m => messageCard(m)).join(''), true)) : '';
  return '<p class="note">' + (request.display === 'redacted' ? 'Verified before redaction' : 'Verified reconstruction') + '</p>'
    + fold(system, messageCard(messages[0]), !context.systemRepeated)
    + (split > 1 ? fold('Trigger', messageCard(messages[1]), !context.prefixRepeated) : '')
    + '<div class="additions"><h3>' + (shortening ? 'Shortening input' : split === 1 ? 'Trigger and new messages' : 'New messages') + '</h3>'
    + additions.map(m => messageCard(m)).join('') + '</div>'
    + inventory(request)
    + history
    + fold('Full request JSON · display copy', block(JSON.stringify(body)));
}

function outputs(i) {
  const out = i.output;
  const reply = out?.message ? messageCard(out.message) : '<p>No reply recorded</p>';
  const finish = out?.finish_reason;
  const truncation = finish === 'length' ? '<p class="warn">Reply truncated · provider reported a length limit.</p>' : '';
  const proposal = i.proposal;
  const status = out?.reasoningStatus === 'excluded' ? 'Reasoning text was recorded and is excluded by review policy.'
    : out?.reasoningStatus === 'absent' ? 'The recorded reply contains no reasoning text in the recognized fields.'
    : 'Reasoning text availability is unknown.';
  return '<p class="note">' + status + ' The reasoning token count in Metadata measures usage. It cannot tell us whether text was recorded.</p>'
    + reply + rows([['Finish reason', finish]]) + truncation
    + (proposal ? fold(proposal.shortened ? 'Proposal before shortening' : 'Original proposal arguments', block(proposal.original))
      + fold((proposal.shortened ? 'Recorded proposal after shortening' : 'Recorded proposal')
        + (proposal.rendered ? ' · after figure rendering' : ''), block(proposal.final)) : '');
}

function metadata(a, i) {
  const out = i.output ?? {}, input = i.input ?? {};
  const body = i.request?.body;
  const hidden = i.request?.display === 'unavailable' ? 'Withheld by privacy policy' : undefined;
  const settings = body && Object.fromEntries(Object.entries(body).filter(([k]) => !['messages', 'tools', 'tool_choice'].includes(k)));
  return '<h3>Recorded usage</h3>' + rows([
    ['Response model', out.model], ['Input tokens', out.prompt_tokens], ['Cached tokens', out.cached_tokens],
    ['Output tokens', out.completion_tokens], ['Reasoning tokens', out.reasoning_tokens], ['Total tokens', out.total_tokens],
    ['Output limit (tokens)', body?.max_completion_tokens ?? hidden],
  ]) + fold('Request settings', block(settings ?? hidden))
    + '<h3>Timing and cost</h3>' + rows([['Start (ms)', input.start_ms], ['End (ms)', out.end_ms],
      ['Latency (ms)', out.latency_ms], ['Backoff (ms)', out.backoff_ms], ['Reply settlement (µUSD)', out.settled_micros]])
    + i.attempts.map(t => fold('Transport attempt ' + (t.attempt ?? 'unknown'), rows([
      ['Event', t.seq], ['Started', t.started_at], ['HTTP status', t.http_status], ['Backoff (ms)', t.backoff_ms],
      ['Retry-After', t.retry_after], ['Reserved (µUSD)', t.reserved_micros], ['Settled (µUSD)', t.settled_micros],
    ]))).join('')
    + '<h3>Provenance</h3>' + rows([['Intent event', i.seq], ['Reply event', i.reply], ['Request bytes', input.request_bytes],
      ['Request SHA-256', input.request_sha256], ['Prompt SHA-256', i.request?.recorded.prompt_sha256], ['Harness', a.harness_version],
      ['Attempt head', a.head]]);
}

export function inspector(a, i) {
  return '<div class="inspector">' + fold('Inputs', inputs(i), true) + fold('Outputs', outputs(i), true)
    + fold('Metadata', metadata(a, i)) + '</div>';
}
