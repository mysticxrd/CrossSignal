// Ticket 01 of e1-mistake-types (.scratch/e1-mistake-types/spec.md): one row per model call, read from what the
// harness already saves, so a known mistake type can be noticed wherever it happens. Every E1 call goes through
// sendE1 (e1/provider.mjs), and each caller keeps the answered call whole: the run log's `send_outcome.response`
// (agent and shortener, e1/loop.mjs transmit), the judge file's `raw` and `usage` (e1/judge.mjs judgeOnce) and the
// probe's `<name>.response.json` (e1/probe.mjs). Nothing here sends, writes or changes a run: it only reads.
// order-recovery's transport and the v0.1 investigator's are separate and not read.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { JUDGE_SETTINGS } from './judge.mjs';
import { LOOP_CAPS, countCalls } from './loop.mjs';
import { SHORTEN } from './shorten.mjs';

// Output caps by component, as the code sets them now. The agent's is only the default: a batch's own limit is read from
// the batch.json beside its run logs. Any other call sent under another cap is read with `--cap`.
export const CAPS = Object.freeze({ agent: LOOP_CAPS.output_tokens, shorten: SHORTEN.output_tokens,
  judge: JUDGE_SETTINGS.max_completion_tokens, calls: LOOP_CAPS.calls });
// The owner's rule (B + A): at least half the call's own cap, or over three times its component's median.
// `repeat_runs` (ticket 02): a tool refusal seen in this many runs of what is read is a rule the model keeps breaking.
export const RULE = Object.freeze({ share: 0.5, ratio: 3, min_sample: 5, repeat_runs: 3 });
// Every check the report runs; docs/mistake-types.md names its checks from this list (tests/e1-mistake-types.test.mjs).
export const CHECKS = Object.freeze(['cut_off', 'near_cap', 'above_median', 'forced_at_call_cap', 'calls_above_median',
  'repeated_refusal', 'refused_twice_in_a_row', 'no_answer']);

const capOf = (component, caps) => caps[component] ?? caps[component.split(':')[0]] ?? null;

function answered(source, run_id, component, send, response, caps, cap = capOf(component, caps)) {
  const usage = response?.usage ?? {}, finish = response?.choices?.[0]?.finish_reason ?? null;
  return { source, run_id, component, send, answered: true, finish, output: usage.completion_tokens ?? null,
    reasoning: usage.completion_tokens_details?.reasoning_tokens ?? 0, cap };
}

// A tool's refusals as the run log keeps them, one per field, keyed `tool (field)` with the rule's description when the
// envelope gives it. propose bundles every rule a proposal breaks into one envelope (`fields`, e1/tools/propose.mjs
// ruleError) whose description counts them, so each bundled field is its own refusal with no description of its own:
// mending one field then leaves the other's key unchanged. The loop's own refusals (not alone, turn full, no calls left)
// share one description and no field: their note names the reason, so it stands in for the field.
function refusalsIn(intent, outcome) {
  let envelope;
  try { envelope = JSON.parse(outcome.result); } catch { return []; }
  const error = envelope?.error, tool = intent?.tool ?? 'unknown tool';
  if (!error) return [];
  if (Array.isArray(error.fields) && error.fields.length > 1) return error.fields.map(field => ({ key: `${tool} (${field})`, description: null }));
  return [{ key: `${tool} (${error.field ?? envelope.note ?? '-'})`, description: error.description ?? error.code ?? null }];
}

// One run log's tool refusals, the description each key was refused with, and the refusals that came back twice in a
// row: the same tool refused on the same field on its next call too.
function refusalsOf(events) {
  const intents = new Map(events.filter(e => e.type === 'call_intent').map(e => [e.seq, e]));
  const refusals = [], described = {}, twice = [], last = new Map();
  for (const outcome of events.filter(e => e.type === 'call_outcome')) {
    const intent = intents.get(outcome.intent), found = refusalsIn(intent, outcome), before = last.get(intent?.tool) ?? [];
    for (const { key, description } of found) {
      refusals.push(key);
      if (description) described[key] ??= description;
      if (before.includes(key) && !twice.includes(key)) twice.push(key);
    }
    last.set(intent?.tool, found.map(r => r.key));
  }
  return { refusals, refusal_descriptions: described, refused_twice: twice };
}

export function rowsFromRunLog(events, source, caps = CAPS) {
  const header = events[0], run_id = header.run_id;
  const outcomes = new Map(events.filter(e => e.type === 'send_outcome').map(e => [e.intent, e]));
  const calls = events.filter(e => e.type === 'send_intent').map(intent => {
    const component = intent.purpose === 'shorten_summary' ? 'shorten' : 'agent', outcome = outcomes.get(intent.seq);
    return outcome ? answered(source, run_id, component, intent.send, outcome.response, caps)
      : { source, run_id, component, send: intent.send, answered: false };
  });
  const forced = events.find(e => e.type === 'send_intent' && e.forced_by === 'calls');
  return { calls, run: { source, run_id, case_id: header.case_id ?? null, calls: countCalls(events), call_cap: caps.calls,
    forced_at_call_cap: Boolean(forced), ...refusalsOf(events) } };
}

// One judge file's lines: a row per judge call. A call with no answer saved (provider failure) has no `raw`.
export const rowsFromJudgeFile = (lines, source, caps = CAPS) => lines.map(line => (line.raw
  ? answered(source, line.run_id, `judge:${line.judge}`, line.send, line.raw, caps)
  : { source, run_id: line.run_id, component: `judge:${line.judge}`, send: line.send ?? null, answered: false }));

// An even count averages its two middle values, as e1/tools/checks.mjs does.
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2 : null;
};

// The flags. Each is { check, ...row or run, why }. Observe only: the report prints them, nothing acts on them.
export function flag(calls, runs, rule = RULE) {
  const flags = [], byComponent = new Map();
  for (const c of calls.filter(c => c.answered)) byComponent.set(c.component, [...(byComponent.get(c.component) ?? []), c]);
  const medians = new Map([...byComponent].map(([k, rows]) => [k, rows.length >= rule.min_sample ? median(rows.map(r => r.reasoning)) : null]));
  for (const c of calls) {
    if (!c.answered) { flags.push({ check: 'no_answer', ...c, why: 'no saved answer' }); continue; }
    if (c.finish === 'length') flags.push({ check: 'cut_off', ...c, why: `cut at ${c.output} of ${c.cap ?? '?'} output tokens` });
    else if (c.cap && c.output >= rule.share * c.cap) flags.push({ check: 'near_cap', ...c, why: `${c.output} of ${c.cap} output tokens` });
    const m = medians.get(c.component);
    if (m && c.reasoning > rule.ratio * m) flags.push({ check: 'above_median', ...c, why: `reasoning ${c.reasoning}, component median ${m}` });
  }
  // A run voided before its first call says nothing about how many calls a run takes.
  const calling = runs.filter(r => r.calls > 0);
  const callMedian = calling.length >= rule.min_sample ? median(calling.map(r => r.calls)) : null;
  const descriptions = Object.assign({}, ...runs.map(r => r.refusal_descriptions ?? {}));
  const said = key => (descriptions[key] ? `${key}: ${descriptions[key]}` : key);
  for (const r of runs) {
    if (r.forced_at_call_cap) flags.push({ check: 'forced_at_call_cap', ...r, why: `${r.calls} of ${r.call_cap} calls, proposal forced` });
    if (callMedian && r.calls > rule.ratio * callMedian) flags.push({ check: 'calls_above_median', ...r, why: `${r.calls} calls, median run ${callMedian}` });
    for (const refusal of r.refused_twice ?? []) flags.push({ check: 'refused_twice_in_a_row', ...r, why: said(refusal) });
  }
  const seen = new Map();
  for (const r of runs) for (const refusal of new Set(r.refusals ?? [])) seen.set(refusal, [...(seen.get(refusal) ?? []), r.run_id]);
  for (const [refusal, ids] of seen) {
    if (ids.length >= rule.repeat_runs) flags.push({ check: 'repeated_refusal', refusal, runs: ids, why: `${said(refusal)} in ${ids.length} of ${runs.length} run logs` });
  }
  return flags;
}

const walk = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

// Reads every file under `dirs`. A file is a run log (first line a run's header), a judge file (lines carry `judge` and
// `judge_version`), a probe answer (`<name>.response.json`, its cap from `<name>.request.json`) or not a call record;
// every file and every unreadable line is accounted for, so the report shows what it read against what it found.
// `named` holds the caps the caller set by hand, which win over a batch's own.
export function readCalls(dirs, named = {}) {
  const caps = { ...CAPS, ...named };
  const calls = [], runs = [], files = { found: 0, read: 0, other: [] }, skipped = [], limits = new Map();
  // The agent's cap in the batch a run log sits in. A pin from before output limits, or no pin, means the default.
  const agentCap = folder => {
    if (named.agent) return named.agent;
    if (!limits.has(folder)) {
      let limit = null;
      try { limit = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8')).output_limit; } catch { /* no pin to read */ }
      limits.set(folder, limit ?? CAPS.agent);
    }
    return limits.get(folder);
  };
  for (const path of dirs.flatMap(walk)) {
    files.found += 1;
    // A probe send is its request (saved before the send); its answer beside it is read with it. A request with no
    // answer is a send that failed (e1/probe.mjs records the refusal in outcomes.json), so it is a row with no answer.
    if (path.endsWith('.request.json')) {
      const reply = path.replace(/\.request\.json$/, '.response.json'), run_id = basename(dirname(path)), send = basename(path, '.request.json');
      try {
        const request = JSON.parse(readFileSync(path, 'utf8'));
        calls.push(existsSync(reply)
          ? answered(path, run_id, 'probe', send, JSON.parse(readFileSync(reply, 'utf8')), caps, request.max_completion_tokens ?? null)
          : { source: path, run_id, component: 'probe', send, answered: false });
        files.read += 1;
      } catch (error) { skipped.push({ path, line: null, why: `probe send unreadable: ${error.code ?? error.message}` }); }
      continue;
    }
    if (path.endsWith('.response.json')) {
      // Read with its request above; an answer with no request beside it is listed, not allowed to stop the report.
      if (existsSync(path.replace(/\.response\.json$/, '.request.json'))) files.read += 1;
      else skipped.push({ path, line: null, why: 'probe answer with no request' });
      continue;
    }
    if (!path.endsWith('.jsonl')) { files.other.push(path); continue; }
    const lines = [];
    readFileSync(path, 'utf8').split('\n').forEach((text, i) => {
      if (!text.trim()) return;
      try { lines.push(JSON.parse(text)); } catch { skipped.push({ path, line: i + 1, why: 'not JSON' }); }
    });
    // The simulator's own log (`.sim.jsonl`) opens with a header too, but carries no run id and no sends.
    if (lines[0]?.type === 'header' && lines[0].run_id) {
      const { calls: c, run } = rowsFromRunLog(lines, path, { ...caps, agent: agentCap(dirname(path)) });
      calls.push(...c); runs.push(run); files.read += 1;
    } else if (lines.length && lines.every(l => l.judge && l.judge_version)) {
      calls.push(...rowsFromJudgeFile(lines, path, caps)); files.read += 1;
    } else files.other.push(path);
  }
  return { calls, runs, files, skipped };
}

export function renderReport({ calls, runs, files, skipped }, flags) {
  const components = [...new Set(calls.map(c => c.component))].sort();
  const count = check => flags.filter(f => f.check === check).length;
  const subject = f => (f.refusal ? 'tool' : `${f.component ?? 'run'} ${f.run_id}${f.send != null ? ` send ${f.send}` : ''}`);
  return [
    `Files read ${files.read} of ${files.found} (${files.other.length} not call records)`,
    ...skipped.map(s => `skipped ${s.path}${s.line ? `:${s.line}` : ''}: ${s.why}`),
    `Calls ${calls.length} (${calls.filter(c => !c.answered).length} with no answer) in ${runs.length} run logs`,
    ...components.map(k => {
      const rows = calls.filter(c => c.component === k && c.answered), cut = rows.filter(c => c.finish === 'length').length;
      const caps = [...new Set(rows.map(c => c.cap ?? 'unknown'))].sort((a, b) => a - b).join(' or ');
      return `  ${k}: ${rows.length} answered, ${cut} cut off, cap ${caps || '-'}, median reasoning ${median(rows.map(r => r.reasoning)) ?? '-'}`;
    }),
    `Flags: ${CHECKS.map(check => `${check} ${count(check)}`).join(', ')}`,
    ...flags.filter(f => f.check !== 'no_answer').map(f => `${f.check} ${subject(f)}: ${f.why}`),
  ].join('\n');
}
