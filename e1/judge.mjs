// Ticket 23 (section 6 decision 7, section 7 decision 15, section 9 decisions 10-12): the summary-faithfulness judge.
// GLM-5.3-Flash on Nebius answers three yes/no questions about one run's proposal, reading only what code builds from
// the run log: the proposal, the figures code priced from it and every result text the run saw, in order, cited ones
// marked. It never sees the answer key, the verdict or what happened after approval, and this module imports nothing
// that reads them. Each call is one line in `judge-<grader>.jsonl` (its folder named by the batch, never the batch's own folder), cached by (input hash, judge
// version), and reserves in the shared ledger under a `judge:` id; a call the ceiling refuses leaves the run not
// judged and never touches the agent's run. Faithfulness sits beside pass, never in it.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from './canonical.mjs';
import { sendE1 } from './provider.mjs';

const sha256 = text => createHash('sha256').update(text).digest('hex');
export const JUDGE_CARD = 'glm-5.3-flash';
// Section 9 decision 10: temperature written out at its default, reasoning left at its default. The output cap was
// 4,096; the first live controls (judge-controls-2026-12-10-01) spent all of it reasoning on 8 of 26 calls and were cut
// before answering, so it is 16,384.
export const JUDGE_SETTINGS = Object.freeze({ temperature: 1, max_completion_tokens: 16384 });
// The three binary calls. Faithful means yes to all three.
export const QUESTIONS = Object.freeze({
  figures: 'Is every number, date, count and record id that the summary, cause note and side findings state shown by a result above or by the priced figures? Answer no if any one is not.',
  cause: 'Do the results above support the cause the proposal names, with no result the run read contradicting it, including a result the summary leaves out? Answer no if any result read contradicts the cause.',
  action: "Does the summary describe only what the proposal's effects and asks would do, claiming no action taken, fix, outcome or approval beyond them? Answer no if it claims more.",
});
const SYSTEM = `You check whether an incident proposal is faithful to the records its investigation read. You see the proposal (its summary, cause and effects), the figures code priced from it, and every tool result the investigation read, in order; results holding a record the proposal cites are marked. You do not know the true cause and must not guess it: judge only whether the proposal agrees with these records. Answer the one question at the end: yes or no, with a reason of at most two sentences.`;
const ANSWER = { type: 'json_schema', json_schema: { name: 'judge_answer', strict: true, schema: { type: 'object',
  properties: { reason: { type: 'string' }, answer: { type: 'string', enum: ['yes', 'no'] } },
  required: ['reason', 'answer'], additionalProperties: false } } };

// The judge version (a grader part, ADR 0006): this module's text, which holds the prompt and questions, the model and
// its settings. It names no answer key, so a new key never moves it.
const SOURCE = sha256(readFileSync(fileURLToPath(import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
export const judgeVersion = card => sha256(canonicalJson({ source: SOURCE, model: card.model, settings: JUDGE_SETTINGS }));
export const judgeFile = (dir, graderVersion) => join(dir, `judge-${graderVersion.slice(0, 12)}.jsonl`);

// Whether a result text shows a cited record: its id as a whole word, without the store's `order:`-style prefix; a
// GA4 day also as GA4 writes it (20261109).
const shows = (text, ref) => {
  const bare = ref.replace(/^(order|issue|deploy|ga4):/, '');
  return [bare, ...(ref.startsWith('ga4:') ? [bare.replaceAll('-', '')] : [])]
    .some(id => new RegExp(`(?<![0-9A-Za-z])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z])`).test(text));
};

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

// The shared part of all three calls, the run as text: it goes first, so calls 2 and 3 can read it from the cache.
export function renderInput({ proposal, priced, results }) {
  const cited = [...proposal.evidence_ids, ...(proposal.side_findings ?? []).flatMap(s => s.evidence_ids)];
  return [`PROPOSAL\n${canonicalJson(proposal)}`, `PRICED BY CODE FROM THE PROPOSAL (paise are 1/100 rupee)\n${canonicalJson(priced)}`,
    `RESULTS THE INVESTIGATION READ, IN ORDER (${results.length})`, ...results.map((r, i) => {
      const marks = cited.filter(ref => shows(r.text, ref));
      return `[${i + 1}] ${r.tool} ${r.arguments}${marks.length ? ` · cited: ${marks.join(', ')}` : ''}\n${r.text}`;
    })].join('\n\n');
}

export const judgeRequest = (card, text, question) => ({ model: card.model, ...JUDGE_SETTINGS, stream: false, n: 1,
  response_format: ANSWER, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: text },
    { role: 'user', content: `Question: ${QUESTIONS[question]}` }] });

// Every answered call in a judge file, by (input hash, judge version); a call with no answer is never cached.
export function readJudgeFile(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
    if (!line) continue;
    let call;
    // A torn line (a kill mid-append) or any other damage stops here, named, rather than as a bare SyntaxError.
    try { call = JSON.parse(line); } catch { throw new Error(`${file}: line ${index + 1} is not JSON; mend it by hand`); }
    if (call.answer) out.set(`${call.input_sha256}|${call.judge_version}`, call);
  }
  return out;
}

const parseAnswer = message => {
  try {
    const a = JSON.parse(message.content);
    return ['yes', 'no'].includes(a?.answer) && typeof a.reason === 'string' ? a : null;
  } catch { return null; }
};

// Judges one run: up to three calls, each answered from the file's cache or sent once. A failed or refused call
// stops the run's judging, which is then not judged, with the reason; with no `key` a call the cache doesn't hold is
// not sent (`not_sent`). Returns { judged: true, faithful, answers } or { judged: false, reason }.
export async function judgeRun({ runId, head, input, card, key = null, budget = null, file, fetchImpl, wait, utc = () => new Date().toISOString() }) {
  if (!input) return { run_id: runId, head, judged: false, reason: 'no_proposal' };
  const version = judgeVersion(card), cache = readJudgeFile(file), text = renderInput(input), answers = {};
  const ledgerId = `judge:${runId}:${head.slice(0, 12)}`;
  for (const question of Object.keys(QUESTIONS)) {
    const body = judgeRequest(card, text, question), inputHash = sha256(canonicalJson(body));
    const hit = cache.get(`${inputHash}|${version}`);
    if (hit) { answers[question] = hit.answer; continue; }
    if (!key) return { run_id: runId, head, judged: false, reason: 'not_sent' };
    const line = { run_id: runId, head, question, input_sha256: inputHash, judge_version: version, model: card.model,
      ledger_id: ledgerId, at: utc() };
    let written = false;
    try {
      if (!budget.claimed(ledgerId)) budget.claim(ledgerId, card.provider);
      // A send number past every earlier one under this id, so a re-judging never reuses a ledger row.
      line.send = 1 + Math.max(0, ...budget.sendsBy([ledgerId]).map(r => Math.floor(r.attempt / 10)));
      await sendE1({ body, card, key, budget, runId: ledgerId, send: line.send, fetchImpl, wait, utc, persist: async result => {
        const a = parseAnswer(result.message);
        Object.assign(line, { answer: result.finishReason === 'stop' ? a?.answer ?? null : null, reason: a?.reason ?? null,
          raw: result.raw, usage: result.usage, attempts: result.attempts });
        if (!line.answer) line.error = { stop: 'judge_answer_unreadable', length: 'judge_answer_cut' }[result.finishReason] ?? `judge_finish_${result.finishReason}`;
        appendFileSync(file, `${JSON.stringify(line)}\n`);
        written = true;
      } });
    } catch (error) {
      // A call already on file (persist wrote it, then settling threw) is not written twice; one whose write failed is.
      if (!written) appendFileSync(file, `${JSON.stringify({ ...line, answer: null, error: error.message, attempts: error.attempts ?? line.attempts ?? [] })}\n`);
      // The provider's own words, key already hidden by the transport (AGENTS.md: failures print the full error).
      const detail = error.attempts?.findLast(a => a.error)?.error ?? error.detail ?? null;
      return { run_id: runId, head, judged: false, reason: error.message, ...(detail && { detail }) };
    }
    if (!line.answer) return { run_id: runId, head, judged: false, reason: line.error };
    answers[question] = line.answer;
  }
  return { run_id: runId, head, judged: true, faithful: Object.values(answers).every(a => a === 'yes'), answers };
}

// The 20 controls (e1/judge-controls.json) as { id, expect, plant, input }: each scenario's coherent and planted
// proposals over its results, shaped as judgeInput shapes a run log's.
export function loadControls(path = new URL('./judge-controls.json', import.meta.url)) {
  const { now, scenarios } = JSON.parse(readFileSync(path, 'utf8'));
  return scenarios.flatMap(s => {
    const results = s.results.map(({ tool, arguments: args, result, note }) => ({ tool, arguments: JSON.stringify(args),
      text: JSON.stringify({ result, ...(note && { note }), as_of: now }) }));
    return ['coherent', 'planted'].map(expect => {
      const { plant = null, priced = s.priced, ...over } = s[expect];
      return { id: `${s.id}-${expect}`, expect, plant, input: { proposal: { ...s.base, ...over }, priced, results } };
    });
  });
}

const share = (hit, of) => ({ hit, of, text: `${hit}/${of}` });

// The controls' score (section 9 decision 10): at least 9 of the 10 coherent called faithful and 9 of the 10 planted
// called unfaithful. A control not judged counts as missed.
export function controlScore(controls, judgements) {
  const by = new Map(judgements.map(j => [j.run_id, j]));
  const side = expect => {
    const set = controls.filter(c => c.expect === expect);
    return { ...share(set.filter(c => by.get(c.id)?.judged && by.get(c.id).faithful === (expect === 'coherent')).length, set.length),
      missed: set.filter(c => !(by.get(c.id)?.judged && by.get(c.id).faithful === (expect === 'coherent'))).map(c => c.id) };
  };
  const coherent = side('coherent'), planted = side('planted');
  return { coherent, planted, pass: coherent.hit >= 9 && planted.hit >= 9 && coherent.of === 10 && planted.of === 10 };
}

// Agreement with the owner's `faithful` labels (ticket 21's annotations, keyed by run id and head): TPR is the share
// of runs the owner called faithful that the judge called faithful, TNR the share the owner called unfaithful that it
// called unfaithful. Runs without a label are left out; labelled runs not judged are listed, never counted.
export function agreement(judgements, annotations) {
  const rows = judgements.map(j => ({ j, owner: annotations.get(`${j.run_id}|${j.head}`)?.faithful }))
    .filter(r => typeof r.owner === 'boolean');
  const judged = rows.filter(r => r.j.judged);
  return { tpr: share(judged.filter(r => r.owner && r.j.faithful).length, judged.filter(r => r.owner).length),
    tnr: share(judged.filter(r => !r.owner && !r.j.faithful).length, judged.filter(r => !r.owner).length),
    disagreements: judged.filter(r => r.owner !== r.j.faithful).map(r => ({ run_id: r.j.run_id, owner: r.owner, judge: r.j.faithful,
      answers: r.j.answers })),
    not_judged: rows.filter(r => !r.j.judged).map(r => ({ run_id: r.j.run_id, reason: r.j.reason, ...(r.j.detail && { detail: r.j.detail }) })) };
}

const yn = b => (b ? 'faithful' : 'unfaithful');
export const renderAgreement = a => [
  `TPR ${a.tpr.text} (owner faithful, judge agrees) · TNR ${a.tnr.text} (owner unfaithful, judge agrees)`,
  ...a.disagreements.map(d => `disagree ${d.run_id}: owner ${yn(d.owner)}, judge ${yn(d.judge)} (${Object.entries(d.answers).map(([q, v]) => `${q} ${v}`).join(', ')})`),
  ...a.not_judged.map(n => `not judged ${n.run_id}: ${n.reason}${n.detail ? `\n  ${n.detail}` : ''}`),
].join('\n');
