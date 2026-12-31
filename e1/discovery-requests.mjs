// Server only. The discovery queue supplies the expected attempt identity and chain head.
// Older attempts predate batch_sha256, so only their two known plans can be verified.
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
  }],
  ['e143dcbebf9985523de2007d67480919c3e804b5a20a8e220929237373b92c6f', {
    batchHash: '57a4c450a2752e773e4485b26cd142e90b5327346a938f966ac986a7d6370653',
    file: './prompt-v3.json', prompt: 'e8122c5756d8ac6747128514bb026442fe279c3c4e06d3e2284506f53a6a84cb',
    // The shared v3 file names the later pre-claims harness. dev-2 used the same text with its own pin above.
    fileHarness: '6c948dc45ba6e3ea6bc6c1e368cdcbe889e2516d98cbf9b106a03bfa5f20d6be',
  }],
  ['6c948dc45ba6e3ea6bc6c1e368cdcbe889e2516d98cbf9b106a03bfa5f20d6be', {
    file: './prompt-v3.json', prompt: 'e8122c5756d8ac6747128514bb026442fe279c3c4e06d3e2284506f53a6a84cb',
  }],
  ['d695a6ae0d150e0cfa836f67326e5562ba4f729636fc203a4ef6d518a53aebff', {
    prompt: '61d9c229fbb75bf7d752f55264312df6fe3c236941cfbef1299b3e050456639f',
    claims: true,
  }],
  // The same two prompts under the 32,768-token output limit (e1/loop.mjs OUTPUT_LIMITS).
  ['892fda65be346a348e6775bc302908712b25bf2c009c229c0800221bdce50e40', {
    file: './prompt-v3.json', prompt: 'e8122c5756d8ac6747128514bb026442fe279c3c4e06d3e2284506f53a6a84cb', limit: 32768,
    fileHarness: '6c948dc45ba6e3ea6bc6c1e368cdcbe889e2516d98cbf9b106a03bfa5f20d6be',
  }],
  ['5b7d83ba1b6dbcf8be8d67f49ba15b3f18b7434c097d704d6f7905cfae62975c', {
    prompt: '61d9c229fbb75bf7d752f55264312df6fe3c236941cfbef1299b3e050456639f', claims: true, limit: 32768,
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

function historicalBody(model, effort, limit, tools, messages, forced) {
  return {
    model, temperature: 1, reasoning_effort: effort, max_completion_tokens: limit,
    stream: false, n: 1, store: false,
    tool_choice: forced ? { type: 'function', function: { name: 'propose' } } : 'required',
    tools: forced ? tools.filter(t => t.function.name === 'propose') : tools, messages,
  };
}

function shorteningBody(model, shorten, delta) {
  return {
    model, temperature: 1, reasoning_effort: 'low', max_completion_tokens: shorten.output,
    stream: false, n: 1, store: false,
    messages: [{ role: 'system', content: shorten.system }, ...delta],
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The pinned toolsets have unique function names. Count a move only when two
// surviving names switch relative order, even if a definition also changed.
function schemaChanges(before, after) {
  const index = tools => new Map(tools.map(tool => [tool.function.name, tool]));
  const old = index(before), current = index(after);
  const retained = [...current.keys()].filter(name => old.has(name));
  const position = new Map([...old.keys()].map((name, i) => [name, i]));
  return {
    added: [...current.keys()].filter(name => !old.has(name)),
    removed: [...old.keys()].filter(name => !current.has(name)),
    changed: retained.filter(name => !same(old.get(name), current.get(name))),
    reordered: retained.filter((name, i) => retained.some((other, j) =>
      (i < j) !== (position.get(name) < position.get(other)))),
  };
}

// Compare adjacent verified wire values before masking. A withheld send breaks continuity.
export function compareContext(previous, body, added) {
  const inventory = { schemaHash: sha256(JSON.stringify(body.tools ?? [])) };
  if (!previous) return inventory;
  const schemasRepeated = same(previous.tools, body.tools);
  const choiceRepeated = same(previous.tool_choice, body.tool_choice);
  const split = body.messages.length - added;
  return {
    ...inventory, schemasRepeated, choiceRepeated,
    changes: schemasRepeated ? undefined : schemaChanges(previous.tools ?? [], body.tools ?? []),
    systemRepeated: same(previous.messages[0], body.messages[0]),
    prefixRepeated: split > 1 && same(previous.messages, body.messages.slice(0, split)),
  };
}

function reconstruct(source) {
  const pin = json(join(dirname(source.path), 'batch.json'));
  const version = versions.get(pin.harness_version);
  if (!version) return { status: 'unavailable' };
  const chain = verifyChain(readFileSync(source.path, 'utf8'));
  if (!chain.ok || chain.head !== source.head || cardinality(chain.events).length
      || !matchesPlan(chain.events[0], pin, source)) return failed();

  const header = chain.events[0];
  if (!version.batchHash && !Object.hasOwn(header, 'batch_sha256')) return { status: 'unavailable' };
  if (sha256(canonicalJson(pin)) !== (version.batchHash ?? header.batch_sha256)
      || (!version.batchHash && pin.prompt_version !== version.prompt)
      || (Object.hasOwn(header, 'prompt_version') && header.prompt_version !== version.prompt)) return failed();

  const tools = json(new URL('./discovery-tools.json', import.meta.url));
  if (sha256(JSON.stringify(tools)) !== toolHash) return failed();
  // v3 and v4 share the shortener and all wire definitions except the last (propose).
  const frozen = !version.batchHash && json(new URL('./discovery-v4.json', import.meta.url));
  if (!version.batchHash && sha256(JSON.stringify(frozen)) !== 'f21dd7adbcdaa6e35824d6fb4f224a31f5eb6c08319a7dfe7f08ee4770cc7ad2') return failed();
  if (version.claims) tools[tools.length - 1] = frozen.propose;
  const system = version.file && json(new URL(version.file, import.meta.url));
  if (system && (system.harness_version !== (version.fileHarness ?? pin.harness_version)
      || system.prompt_version !== version.prompt)) return failed();
  const content = version.claims ? frozen.system : system.text;
  if (sha256(content) !== version.prompt) return failed();

  const messages = [{ role: 'system', content }];
  const requests = [];
  let previous;
  for (const intent of chain.events) {
    if (intent.type !== 'send_intent') continue;
    const delta = intent.new_messages.map(message);
    if (!delta.length || canonicalJson(delta) !== canonicalJson(intent.new_messages)) return failed();
    let body;
    if (intent.purpose === 'shorten_summary') {
      if (!frozen || messages.length === 1 || intent.forced !== undefined || delta.length !== 1
          || delta[0].role !== 'user' || typeof delta[0].content !== 'string') return failed();
      body = shorteningBody(pin.card.model, frozen.shorten, delta);
    } else {
      if (intent.purpose !== undefined || typeof intent.forced !== 'boolean') return failed();
      messages.push(...delta);
      if (messages[1].role !== 'user' || typeof messages[1].content !== 'string') return failed();
      body = historicalBody(pin.card.model, pin.effort ?? 'low', version.limit ?? 8192, tools, messages, intent.forced);
    }
    const payload = JSON.stringify(body);
    if (Buffer.byteLength(payload) !== intent.request_bytes || sha256(payload) !== intent.request_sha256) return failed();

    const context = compareContext(previous, body, delta.length);
    const safe = maskedFields({ body, context }, chain.events.slice(0, intent.seq + 1));
    const display = safe?.body ?? null;
    // Investigation messages are appended in place. Snapshot the verified prefix before the next turn.
    previous = display ? { ...body, messages: body.messages.slice() } : null;
    requests.push({
      recorded: { seq: intent.seq, request_sha256: intent.request_sha256, request_bytes: intent.request_bytes,
        prompt_sha256: sha256(body.messages[0].content), new_messages: delta.length, forced: intent.forced },
      status: 'verified_reconstruction',
      context: safe?.context ?? {},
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
