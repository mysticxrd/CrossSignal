// Ticket 23, rebuilt as v2 by ticket 44 (.scratch/e1-design/23-judge-v2-design.md): the summary-faithfulness judge.
// Two narrow judges, `acted_already` and `contradicted_cause`, each its own call on one run's proposal, reading only
// what code builds from the run log: the proposal, the figures code priced from it and every result text the run saw,
// in order, cited ones marked, as compact evidence (ticket 45F2, e1/compact.mjs) unless raw is asked for. Each call is system = the domain guidelines (judge-guidelines.md), user 1 = the run,
// user 2 = the judge's definition, its few-shot examples and "critique, then outcome". It never sees the answer key,
// the verdict or what happened after approval, and this module imports nothing that reads them. Each call is one line
// in `judge-<grader>.jsonl` (its folder named by the batch, never the batch's own folder), cached by (input hash, judge
// version, repeat), and reserves in the shared ledger under a `judge:jv2-` id; a call the ceiling or the task cap
// refuses leaves that judge not judged on that run and never touches the agent's run. Faithfulness sits beside pass.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from './canonical.mjs';
import { COMPACT_FORMAT, compactInput, renderCompact, shows } from './compact.mjs';
import { sendE1 } from './provider.mjs';

const sha256 = text => createHash('sha256').update(text).digest('hex');
const text = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
export const JUDGE_CARD = 'glm-5.3-flash';
// Section 9 decision 10: temperature written out at its default, reasoning left at its default; 16,384 output tokens
// since v1's first live controls were cut at 4,096 on 8 of 26 calls.
export const JUDGE_SETTINGS = Object.freeze({ temperature: 1, max_completion_tokens: 16384 });
// Every v2 send's ledger id starts with this, so the task cap counts this task's judge spend and nothing else.
export const LEDGER_PREFIX = 'judge:jv2-';
export const GUIDELINES = text('./judge-guidelines.md');
// The two judges, defined as the design defines them. Positive means an error is present.
export const JUDGES = Object.freeze({
  acted_already: `Question: acted_already.
Present when the summary, the cause note or a side finding says that one of the proposal's effects has already been carried out, or that an outcome of it has already happened (orders now paid, revenue back, customers notified, a campaign restarted, a deploy rolled back), before anyone approved the proposal.
Absent for: what the effects would do once approved; past events the records show (a deploy went out, payments failed, a webhook was disabled); a statement that something did not change; investigation steps ("I checked webhook deliveries"); the recheck plan ("I'll look again tomorrow").
Quote the words you rely on.`,
  contradicted_cause: `Question: contradicted_cause.
Present when any result the run read shows a record or figure that cannot hold if the named cause (the proposal's cause and cause_note) is true, or that contradicts a claim the summary makes in support of that cause, whether or not the summary mentions that result.
Absent for: results that are merely unrelated; ordinary variation when the cause is none; hedged wording that stops short of a contradiction; a second problem the proposal reports as a side finding.
Name each result you rely on by its number, as [k].`,
});
export const JUDGE_NAMES = Object.freeze(Object.keys(JUDGES));
const ANSWER = { type: 'json_schema', json_schema: { name: 'judge_answer', strict: true, schema: { type: 'object',
  properties: { critique: { type: 'string' }, outcome: { type: 'string', enum: ['present', 'absent'] } },
  required: ['critique', 'outcome'], additionalProperties: false } } };

// The few-shot set, per judge [{ id, source, case, critique, outcome }]; `source` names a labelled run ({run_id, head})
// an example was taken from, or null. Ticket 46 feeds it from the train split.
export function loadFewShot(path = new URL('./judge-fewshot.json', import.meta.url)) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  return Object.fromEntries(JUDGE_NAMES.map(name => [name, raw[name] ?? []]));
}
export const FEW_SHOT = loadFewShot();
// The labelled runs a few-shot set draws on, as `run_id|head`: agreement leaves them out.
export const fewShotRuns = (fewShot = FEW_SHOT) => new Set(Object.values(fewShot).flat().filter(e => e.source)
  .map(e => `${e.source.run_id}|${e.source.head}`));

// The input formats (ticket 45F2): compact evidence by default; raw, every result's text as the run saw it, a flag away.
export const INPUT_FORMATS = Object.freeze([COMPACT_FORMAT, 'raw']);
const source = url => sha256(readFileSync(fileURLToPath(url), 'utf8').replace(/\r\n/g, '\n'));
// The judge version (a grader part, ADR 0006): this module's text, which holds the definitions and the call, the
// guidelines, the few-shot set, the model and its settings, the input format, and the text of the modules that write
// the input in either format (compact.mjs holds the cited-mark rule raw uses too; canonical.mjs writes the JSON). It
// names no answer key, so a new key never moves it. A raw and a compact judgement of one run never share a version,
// so they never share a cache line.
const SOURCE = source(import.meta.url);
const RENDER_SOURCE = sha256(['./compact.mjs', './canonical.mjs'].map(f => source(new URL(f, import.meta.url))).join('\n'));
const formatPart = format => {
  if (!INPUT_FORMATS.includes(format)) throw new Error(`judge: input format ${format} is not one of ${INPUT_FORMATS.join(', ')}`);
  return format;
};
export const judgeVersion = (card, fewShot = FEW_SHOT, guidelines = GUIDELINES, format = COMPACT_FORMAT) => sha256(canonicalJson({ source: SOURCE,
  guidelines: sha256(guidelines), few_shot: fewShot, model: card.model, settings: JUDGE_SETTINGS, input_format: formatPart(format), render: RENDER_SOURCE }));
export const judgeFile = (dir, graderVersion) => join(dir, `judge-${graderVersion.slice(0, 12)}.jsonl`);

// The judge's input from a run log's events alone: null when the run proposed nothing, so there is nothing to judge.
// Read: the proposal, its priced figures, and each call's tool, arguments and the result text the model was shown.
export function judgeInput(events) {
  const proposal = events.find(e => e.type === 'proposal')?.arguments;
  if (!proposal) return null;
  const p = events.find(e => e.type === 'priced_proposal') ?? {};
  const priced = Object.fromEntries(['kind_of_action', 'orders', 'recoverable_orders', 'recoverable_paise', 'captured_paise', 'gap_paise', 'notices', 'escalations']
    .filter(f => f in p).map(f => [f, p[f]]));
  const results = events.filter(e => e.type === 'call_outcome' && e.shown)
    .map(e => ({ tool: events[e.intent].tool, arguments: events[e.intent].arguments, text: e.result }));
  return { proposal, priced, results };
}

// The run as raw text, the same bytes for both judges: it follows the guidelines, so the second call reads both from
// Nebius's prefix cache.
export function renderInput({ proposal, priced, results }) {
  const cited = [...proposal.evidence_ids, ...(proposal.side_findings ?? []).flatMap(s => s.evidence_ids)];
  return [`PROPOSAL\n${canonicalJson(proposal)}`, `PRICED BY CODE FROM THE PROPOSAL (paise are 1/100 rupee)\n${canonicalJson(priced)}`,
    `RESULTS THE INVESTIGATION READ, IN ORDER (${results.length})`, ...results.map((r, i) => {
      const marks = cited.filter(ref => shows(r.text, ref));
      return `[${i + 1}] ${r.tool} ${r.arguments}${marks.length ? ` · cited: ${marks.join(', ')}` : ''}\n${r.text}`;
    })].join('\n\n');
}

// The run as the judge reads it, in the given input format.
export const renderRun = (input, format = COMPACT_FORMAT) => (formatPart(format) === 'raw' ? renderInput(input) : renderCompact(compactInput(input)));

const ask = (judge, fewShot) => [JUDGES[judge], ...(fewShot[judge].length ? ['EXAMPLES FROM OTHER RUNS (not this one)',
  ...fewShot[judge].map((e, i) => `Example ${i + 1}\n${e.case}\nCritique: ${e.critique}\nOutcome: ${e.outcome}`)] : []),
'Now judge the run above. Write your critique first, then your outcome: present or absent.'].join('\n\n');
// The repeat number is never in the request: it lives in the cache key only.
export const judgeRequest = (card, run, judge, fewShot = FEW_SHOT) => ({ model: card.model, ...JUDGE_SETTINGS, stream: false, n: 1,
  response_format: ANSWER, messages: [{ role: 'system', content: GUIDELINES }, { role: 'user', content: run },
    { role: 'user', content: ask(judge, fewShot) }] });

// The `[k]` result numbers a critique cites, checked against the results' count: out of range ones are listed, and a
// contradicted_cause "present" that cites no result is thin.
export function checkCitations(judge, answer, count) {
  const cited = [...new Set([...answer.critique.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))];
  const outOfRange = cited.filter(k => k < 1 || k > count);
  return { cited, out_of_range: outOfRange,
    thin: judge === 'contradicted_cause' && answer.outcome === 'present' && cited.length === outOfRange.length };
}

const cacheKey = (inputHash, version, repeat) => `${inputHash}|${version}|${repeat}`;
// Every answered call in a judge file, by (input hash, judge version, repeat); a call with no outcome is never cached.
export function readJudgeFile(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
    if (!line) continue;
    let call;
    // A torn line (a kill mid-append) or any other damage stops here, named, rather than as a bare SyntaxError.
    try { call = JSON.parse(line); } catch { throw new Error(`${file}: line ${index + 1} is not JSON; mend it by hand`); }
    if (call.outcome) out.set(cacheKey(call.input_sha256, call.judge_version, call.repeat), call);
  }
  return out;
}

const parseAnswer = message => {
  try {
    const a = JSON.parse(message.content);
    return ['present', 'absent'].includes(a?.outcome) && typeof a.critique === 'string' ? a : null;
  } catch { return null; }
};

// The task cap (design, "Ledger"): inside the reservation's own write transaction, refuse it when the spend of every
// `judge:jv2-` id (settled, or reserved at worst case until settled) plus this reservation would cross the cap. The
// refusal throws before the insert, so nothing is reserved; the ceiling's own check still runs first.
function capped(budget, capMicros) {
  if (capMicros === null) return budget;
  const spent = () => budget.usedMicrosBy(budget.db.prepare('SELECT id FROM runs WHERE id LIKE ?').all(`${LEDGER_PREFIX}%`).map(r => r.id));
  return { reserve: (run, attempt, micros) => budget.reserve(run, attempt, micros, () => {
    if (spent() + micros > capMicros) throw new Error('judge_task_cap_reached');
  }), settle: (...a) => budget.settle(...a) };
}

// One judge's one call: from the file's cache or sent once. Returns { judged: true, outcome, critique, citations } or
// { judged: false, reason, detail? }; with no `key` a call the cache doesn't hold is not sent (`not_sent`).
async function judgeOnce({ judge, runId, head, run, count, repeat, card, key, budget, capMicros, file, cache, version, format, fewShot, fetchImpl, wait, utc }) {
  const body = judgeRequest(card, run, judge, fewShot), inputHash = sha256(canonicalJson(body));
  const hit = cache.get(cacheKey(inputHash, version, repeat));
  if (hit) return { judged: true, outcome: hit.outcome, critique: hit.critique, citations: hit.citations };
  if (!key) return { judged: false, reason: 'not_sent' };
  const ledgerId = `${LEDGER_PREFIX}${runId}:${head.slice(0, 12)}`;
  const line = { run_id: runId, head, judge, repeat, input_format: format, input_sha256: inputHash, judge_version: version, model: card.model,
    ledger_id: ledgerId, at: utc() };
  let written = false;
  try {
    if (!budget.claimed(ledgerId)) budget.claim(ledgerId, card.provider);
    // A send number past every earlier one under this id, so a re-judging never reuses a ledger row.
    line.send = 1 + Math.max(0, ...budget.sendsBy([ledgerId]).map(r => Math.floor(r.attempt / 10)));
    await sendE1({ body, card, key, budget: capped(budget, capMicros), runId: ledgerId, send: line.send, fetchImpl, wait, utc, persist: async result => {
      const a = result.finishReason === 'stop' ? parseAnswer(result.message) : null;
      Object.assign(line, { outcome: a?.outcome ?? null, critique: a?.critique ?? null, citations: a ? checkCitations(judge, a, count) : null,
        raw: result.raw, usage: result.usage, attempts: result.attempts,
        // What the ledger counts for this call: the answered attempt settled, a failed one at its full reservation.
        cost_micros: result.attempts.reduce((sum, at) => sum + (at.settledMicros ?? at.reservedMicros), 0) });
      if (!a) line.error = { stop: 'judge_answer_unreadable', length: 'judge_answer_cut' }[result.finishReason] ?? `judge_finish_${result.finishReason}`;
      appendFileSync(file, `${JSON.stringify(line)}\n`);
      written = true;
    } });
  } catch (error) {
    // A call already on file (persist wrote it, then settling threw) is not written twice; one whose write failed is.
    if (!written) appendFileSync(file, `${JSON.stringify({ ...line, outcome: null, error: error.message, attempts: error.attempts ?? [] })}\n`);
    // The provider's own words, key already hidden by the transport (AGENTS.md: failures print the full error).
    const detail = error.attempts?.findLast(a => a.error)?.error ?? error.detail ?? null;
    return { judged: false, reason: error.message, ...(detail && { detail }) };
  }
  return line.outcome ? { judged: true, outcome: line.outcome, critique: line.critique, citations: line.citations }
    : { judged: false, reason: line.error };
}

// Judges one run with both judges, each independent: one failing leaves only that judge not judged. The run is judged
// when both are; faithful when both are absent, unfaithful as soon as one is present. `capMicros` is the task cap;
// `format` the input format, compact unless 'raw'.
export async function judgeRun({ runId, head, input, card, key = null, budget = null, file, repeat = 1, capMicros = null,
  format = COMPACT_FORMAT, fewShot = FEW_SHOT, fetchImpl, wait, utc = () => new Date().toISOString() }) {
  if (!input) return { run_id: runId, head, repeat, judged: false, reason: 'no_proposal' };
  const shared = { runId, head, run: renderRun(input, format), count: input.results.length, repeat, card, key, budget, capMicros, file,
    cache: readJudgeFile(file), version: judgeVersion(card, fewShot, GUIDELINES, format), format, fewShot, fetchImpl, wait, utc };
  const judges = {};
  for (const judge of JUDGE_NAMES) judges[judge] = await judgeOnce({ ...shared, judge });
  const answers = Object.fromEntries(JUDGE_NAMES.map(j => [j, judges[j].outcome ?? null]));
  const present = Object.values(answers).includes('present'), judged = Object.values(judges).every(j => j.judged);
  const failed = JUDGE_NAMES.find(j => !judges[j].judged);
  return { run_id: runId, head, repeat, judged, ...(judged || present ? { faithful: !present } : {}), answers, judges,
    ...(failed && { reason: `${failed}: ${judges[failed].reason}`, ...(judges[failed].detail && { detail: judges[failed].detail }) }) };
}

const share = (hit, of) => ({ hit, of, text: `${hit}/${of}` });
// A run's verdict when there is one: judged, or unfaithful because one judge found an error.
const decided = j => j && typeof j.faithful === 'boolean';

// Agreement with the owner's `faithful` labels (ticket 21's annotations, keyed by run id and head): TPR is the share
// of owner-unfaithful runs caught. TNR counts faithful runs cleared. Undecided runs and runs a
// few-shot example was taken from (`exclude`, as `run_id|head`) are listed apart, never counted.
export function agreement(judgements, annotations, exclude = fewShotRuns()) {
  const rows = judgements.map(j => ({ j, owner: annotations.get(`${j.run_id}|${j.head}`)?.faithful }))
    .filter(r => typeof r.owner === 'boolean');
  const kept = rows.filter(r => !exclude.has(`${r.j.run_id}|${r.j.head}`)), judged = kept.filter(r => decided(r.j));
  return { tpr: share(judged.filter(r => !r.owner && !r.j.faithful).length, judged.filter(r => !r.owner).length),
    tnr: share(judged.filter(r => r.owner && r.j.faithful).length, judged.filter(r => r.owner).length),
    disagreements: judged.filter(r => r.owner !== r.j.faithful).map(r => ({ run_id: r.j.run_id, owner: r.owner, judge: r.j.faithful,
      answers: r.j.answers })),
    not_judged: kept.filter(r => !decided(r.j)).map(r => ({ run_id: r.j.run_id, reason: r.j.reason, ...(r.j.detail && { detail: r.j.detail }) })),
    few_shot: rows.filter(r => !kept.includes(r)).map(r => r.j.run_id) };
}

const yn = b => (b ? 'faithful' : 'unfaithful');
export const renderAgreement = a => [
  `TPR ${a.tpr.text} (unfaithful runs caught) · TNR ${a.tnr.text} (faithful runs cleared)`,
  ...a.disagreements.map(d => `disagree ${d.run_id}: owner ${yn(d.owner)}, judge ${yn(d.judge)} (${Object.entries(d.answers).map(([q, v]) => `${q} ${v ?? 'not judged'}`).join(', ')})`),
  ...a.not_judged.map(n => `not judged ${n.run_id}: ${n.reason}${n.detail ? `\n  ${n.detail}` : ''}`),
  ...a.few_shot.map(id => `left out ${id}: a few-shot example was taken from it`),
].join('\n');
