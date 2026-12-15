// A provider response can contain private reasoning, echoed prompts and other debug data.
// Select only the public message shape and numeric token counts before discovery masking.
import { escapeHtml as h } from './view-html.mjs';

const text = value => typeof value === 'string' || value === null ? value : undefined;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function message(m) {
  return {
    role: text(m.role), content: text(m.content), refusal: text(m.refusal), tool_call_id: text(m.tool_call_id),
    tool_calls: m.tool_calls?.map(c => ({
      id: text(c.id), type: text(c.type),
      function: { name: text(c.function?.name), arguments: text(c.function?.arguments) },
    })),
  };
}

export function recordedInput(intent, verified) {
  return {
    request_sha256: intent.request_sha256, request_bytes: intent.request_bytes, start_ms: intent.t_ms,
    // An unavailable display of a verified request failed the privacy check. Never fall back to its raw delta.
    additions: verified ? undefined : intent.new_messages?.map(message),
  };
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

function inputs(i) {
  const request = i.request, body = request?.body;
  if (!body) return request ? '<p>Verified request withheld by the privacy check.</p>'
    : '<p>Recorded additions only. Full context, schemas and settings unavailable.</p>' + block(i.input?.additions);
  const { messages, tools, tool_choice } = body;
  const shortening = i.purpose === 'shorten_summary';
  const split = messages.length - request.recorded.new_messages;
  const additions = messages.slice(split);
  const prior = messages.slice(2, split);
  const change = i.toolsChanged ? 'Tools changed · ' : '';
  return '<p class="note">' + (request.display === 'redacted' ? 'Verified before redaction' : 'Verified reconstruction') + '</p>'
    + '<div class="additions"><h3>' + (shortening ? 'Shortening input' : split === 1 ? 'Trigger and new messages' : 'New messages') + '</h3>'
    + block(additions) + '</div>'
    + (shortening ? '<p>No tools in this request.</p>'
      : fold(change + tools.length + (tools.length === 1 ? ' tool schema' : ' tool schemas in request order'), block(tools))
        + '<h3>Tool choice</h3>' + block(tool_choice))
    + fold('System prompt', block(messages[0].content), shortening)
    + (split > 1 ? fold('Trigger', block(messages[1].content)) : '')
    + (prior.length ? '<details data-earlier="' + prior.length + '"><summary>Earlier messages · ' + prior.length
      + '</summary><pre tabindex="0">See the full request below.</pre></details>' : '')
    + fold('Full request JSON · display copy', block(JSON.stringify(body)));
}

function outputs(i) {
  const out = i.output;
  const reply = out?.message ? block(out.message) : '<p>No reply recorded</p>';
  const finish = out?.finish_reason;
  const truncation = finish === 'length' ? '<p class="warn">Reply truncated · provider reported a length limit.</p>' : '';
  const proposal = i.proposal;
  return '<p class="note">Recorded reply fields · privacy filters applied</p>' + reply + rows([['Finish reason', finish]]) + truncation
    + (proposal ? fold(proposal.shortened ? 'Proposal before shortening' : 'Original proposal arguments', block(proposal.original))
      + fold((proposal.shortened ? 'Recorded proposal after shortening' : 'Recorded proposal')
        + (proposal.rendered ? ' · after figure rendering' : ''), block(proposal.final)) : '');
}

function metadata(a, i) {
  const out = i.output ?? {}, input = i.input ?? {};
  const body = i.request?.body;
  const settings = body && Object.fromEntries(Object.entries(body).filter(([k]) => !['messages', 'tools', 'tool_choice'].includes(k)));
  return '<h3>Recorded usage</h3>' + rows([
    ['Response model', out.model], ['Input tokens', out.prompt_tokens], ['Cached tokens', out.cached_tokens],
    ['Output tokens', out.completion_tokens], ['Reasoning tokens', out.reasoning_tokens], ['Total tokens', out.total_tokens],
    ['Output limit (tokens)', body?.max_completion_tokens],
  ]) + fold('Request settings', block(settings))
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
