// Server only. The discovery queue supplies the expected attempt identity and chain head.
// These harnesses logged the prompt indirectly, through the batch harness, not in each header.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { batchRunId } from './batch.mjs';
import { canonicalJson } from './canonical.mjs';
import { maskedFields } from './discovery-card.mjs';
import { cardinality, sha256, verifyChain } from './run-log.mjs';
import { restartId } from './run.mjs';

const versions = new Map([
  // 31f0c05 and de4749a share the ordered wire schemas, request layout and loop settings.
  ['e5242c71dda9f8449e644ab0ffcfd063ff19087fcbd29b5aed414251d83cc5d2', {
    batchHash: '1a06a40fa26498e44c13d8963fa8a1675e058bb2e712a17cc36083372c9c734c',
    file: './prompt-v1.json', prompt: '3a04cffda019d0da5d6d0d60b16849b9cb7dba78536f2819c4a9c3acad8a1843',
    serialize: historicalBody,
  }],
  ['e143dcbebf9985523de2007d67480919c3e804b5a20a8e220929237373b92c6f', {
    batchHash: '57a4c450a2752e773e4485b26cd142e90b5327346a938f966ac986a7d6370653',
    file: './prompt-v3.json', prompt: 'e8122c5756d8ac6747128514bb026442fe279c3c4e06d3e2284506f53a6a84cb',
    // The shared v3 file names the later pre-claims harness. dev-2 used the same text with its own pin above.
    fileHarness: '6c948dc45ba6e3ea6bc6c1e368cdcbe889e2516d98cbf9b106a03bfa5f20d6be',
    serialize: historicalBody,
  }],
]);
const toolHash = 'cf64f11b23aa76a2a19bf73fff24f57ddfd656006d665be1490e6d3318b51d64';
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const failed = () => ({ status: 'verification_failed' });

function matchesPlan(header, pin, source) {
  const { case_id: caseId, repeat, attempt, run_id: id } = header;
  const { batch, harness_version: harness } = pin;
  const first = batchRunId({ batch, caseId, repeat, harness });
  return header.batch === batch && header.harness_version === harness && header.world_version === pin.world_version
    && header.world === 'simulated' && !header.masked && id === source.run_id
    && pin.cases.includes(caseId) && Number.isInteger(repeat) && repeat >= 1 && repeat <= pin.repeats
    && ((attempt === 1 && id === first && header.restart_of === null)
      || (attempt === 2 && id === restartId(first) && header.restart_of?.run_id === first));
}

// Canonical log keys are sorted. Restore insertion order without parsing embedded JSON strings.
function message({ role, content, tool_call_id, tool_calls }) {
  if (role === 'tool') return { role, tool_call_id, content };
  if (role === 'assistant' && tool_calls) return { role, content, tool_calls: tool_calls.map(call => ({
    id: call.id, type: call.type, function: { name: call.function.name, arguments: call.function.arguments },
  })) };
  if (role === 'user' || role === 'assistant') return { role, content };
  throw Error('Unknown historical role');
}

function historicalBody(model, tools, messages, forced) {
  return {
    model, temperature: 1, reasoning_effort: 'low', max_completion_tokens: 8192,
    stream: false, n: 1, store: false,
    tool_choice: forced ? { type: 'function', function: { name: 'propose' } } : 'required',
    tools: forced ? tools.filter(t => t.function.name === 'propose') : tools, messages,
  };
}

function reconstruct(source) {
  const pin = json(join(dirname(source.path), 'batch.json'));
  const version = versions.get(pin.harness_version);
  if (!version) return { status: 'unavailable' };
  if (sha256(canonicalJson(pin)) !== version.batchHash) return failed();
  const chain = verifyChain(readFileSync(source.path, 'utf8'));
  if (!chain.ok || chain.head !== source.head || cardinality(chain.events).length
      || !matchesPlan(chain.events[0], pin, source)) return failed();

  const system = json(new URL(version.file, import.meta.url));
  const tools = json(new URL('./discovery-tools.json', import.meta.url));
  const header = chain.events[0];
  if ((Object.hasOwn(header, 'prompt_version') && header.prompt_version !== version.prompt)
      || system.harness_version !== (version.fileHarness ?? pin.harness_version)
      || system.prompt_version !== version.prompt || sha256(system.text) !== version.prompt
      || sha256(JSON.stringify(tools)) !== toolHash) return failed();

  const messages = [{ role: 'system', content: system.text }];
  const requests = [];
  for (const intent of chain.events) {
    if (intent.type !== 'send_intent') continue;
    const delta = intent.new_messages.map(message);
    if (typeof intent.forced !== 'boolean' || !delta.length
        || canonicalJson(delta) !== canonicalJson(intent.new_messages)) return failed();
    messages.push(...delta);
    if (messages[1].role !== 'user' || typeof messages[1].content !== 'string') return failed();
    const body = version.serialize(pin.card.model, tools, messages, intent.forced);
    const payload = JSON.stringify(body);
    if (Buffer.byteLength(payload) !== intent.request_bytes || sha256(payload) !== intent.request_sha256) return failed();

    const display = maskedFields(body, chain.events.slice(0, intent.seq + 1));
    requests.push({
      recorded: { seq: intent.seq, request_sha256: intent.request_sha256, request_bytes: intent.request_bytes,
        new_messages: delta.length, forced: intent.forced },
      status: 'verified_reconstruction',
      display: !display ? 'unavailable' : JSON.stringify(display) === payload ? 'exact' : 'redacted',
      body: display,
    });
  }
  return { status: 'verified', prompt_version: version.prompt, requests };
}

export function historicalRequests(source) {
  try { return reconstruct(source); }
  catch (error) {
    return error.code === 'ENOENT' ? { status: 'unavailable' } : failed();
  }
}
