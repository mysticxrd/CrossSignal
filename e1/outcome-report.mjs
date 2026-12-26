// The Phase 2 report and the recorded outcomes, behind a second permission. Code counts what the owner decided.
// It never matches findings, rates them or reads a cause into an outcome.
import { labels } from './adjudication.mjs';
import { decisionCard } from './discovery-card.mjs';
import { turnHistory } from './discovery-history.mjs';
import { discoveryHtml } from './discovery-html.mjs';
import { actionGrade, comparison, read } from './discovery-review.mjs';
import { evidenceTargets } from './judgment-panel.mjs';
import { merchantEvidence } from './merchant-evidence.mjs';
import { runKey } from './review-commitment.mjs';
import { adjudicated } from './reviewer-comparison.mjs';
import { sha256 } from './run-log.mjs';
import { escapeHtml as h } from './view-html.mjs';

const CREDITS = ['agreement', 'human', 'additional', 'rediscovery', 'unknown', 'later', 'unsupported', 'unresolved'];
const ENDING = { proposals: 'Proposal', no_proposal: 'No proposal', exhausted: 'Attempts exhausted' };
// Worst or strongest first. Verification cost sorts cheapest first.
const SCALES = { harm: ['severe', 'moderate', 'minor'], confidence: ['high', 'medium', 'low'], cost: ['low', 'medium', 'high'] };
const minutes = (from, to) => (Date.parse(to.replace(' ', 'T') + 'Z') - Date.parse(from.replace(' ', 'T') + 'Z')) / 60000;

// Everything the owner may approve: both frozen passes, every reveal and every saved decision. Throws while a pair is open.
function cohort(panel, store) {
  const rows = new Map(panel.verified().map(pair => [pair.id, pair.row]));
  const pairs = Object.keys(ENDING).flatMap(status => panel.queue[status].map(key => ({ status, key }))).map(({ status, key }, i) => {
    const source = panel.sources.get(key), id = runKey(source);
    if (!adjudicated(store, source, panel.comparisonScope)) throw Error('Unfinished pair');
    return { n: i + 1, id, key, status, source, events: read(source), ai: rows.get(id), history: store.history(source), reveal: store.reveal(source) };
  });
  if (pairs.length !== 12 || rows.size !== 12) throw Error('Incomplete overlap');
  return { pairs, digest: sha256(JSON.stringify(['outcomes-v1', panel.comparisonScope, pairs.map(p => [p.id, p.reveal, p.history])])) };
}

// A fingerprint identifies what the owner may approve. It grants nothing, and any correction changes it.
export const outcomeDigest = (panel, store) => cohort(panel, store).digest;

function evidenceLabels({ status, source, key }, previous) {
  const trace = turnHistory(source, previous.get(key));
  if (trace.status !== 'recorded' || (status === 'proposals' && !decisionCard(source))) throw Error('Changed evidence');
  return new Map([...evidenceTargets(source, status === 'proposals' ? merchantEvidence(source) : null, trace)].map(([id, t]) => [id, t.label]));
}

// `blind` is the judgment saved before outcomes first opened. Only it feeds the counts. `findings` are the current ones.
function reading(pair, opened, owner, previous) {
  const evidence = evidenceLabels(pair, previous), blind = pair.history[opened.revisions.get(pair.id) - 1].judgment;
  const before = new Set(blind.findings.map(f => JSON.stringify(f)));
  const findings = pair.history.at(-1).judgment.findings.map((f, i) => ({ ...f, n: pair.n,
    id: `${pair.n}.${i + 1}-${sha256(JSON.stringify([pair.id, pair.history.length, i, f])).slice(0, 8)}`,
    after: !before.has(JSON.stringify(f)), sources: [f.link, f.other].filter(Boolean).map(id => evidence.get(id)).filter(Boolean) }));
  const first = pair.history.find(row => row.stage !== 'provisional');
  return { ...pair, blind, findings, corrected: pair.history.length > opened.revisions.get(pair.id),
    original: owner.history(pair.source), elapsed: minutes(pair.reveal.shown_at, first.saved_at) };
}

export function countCohort(pairs) {
  const proposals = pairs.filter(p => p.status === 'proposals');
  const decisions = { yes: { yes: 0, no: 0 }, no: { yes: 0, no: 0 } };
  for (const p of proposals) decisions[p.original[0].decision][p.ai.impression.decision]++;
  const all = pairs.flatMap(p => p.blind.findings.map(f => ({ ...f, n: p.n })));
  const count = test => {
    const found = all.filter(test);
    return { findings: found.length, pairs: new Set(found.map(f => f.n)).size };
  };
  const supported = f => f.support === 'supported';
  return {
    proposals: proposals.length, pairs: pairs.length, decisions, same: decisions.yes.yes + decisions.no.no,
    disagreed: proposals.filter(p => p.original[0].decision !== p.ai.impression.decision).map(p => p.n),
    changed: proposals.filter(p => p.original.at(-1).decision !== p.original[0].decision).length,
    credits: Object.fromEntries(CREDITS.map(credit => [credit, count(f => f.credit === credit)])),
    either: count(f => supported(f) && f.origin !== 'neither').findings,
    aiOnly: count(f => supported(f) && f.origin === 'ai').findings,
    aiReread: count(f => f.credit === 'rediscovery' && f.origin === 'ai').findings,
    conflicts: count(f => f.kind === 'conflict').findings,
    unresolved: pairs.filter(p => p.blind.answers.pair.answer === 'unresolved').map(p => p.n),
    silent: pairs.filter(p => !p.blind.findings.length).length,
    corrected: pairs.filter(p => p.corrected).map(p => p.n),
  };
}

// Missed by both locked originals and supported by recorded evidence that still resolves. An outcome alone never qualifies.
export const sharedMisses = pairs => pairs.flatMap(p => p.findings)
  .filter(f => f.support === 'supported' && f.origin === 'neither' && f.sources.length)
  .map(f => ({ ...f, when: f.after ? 'After outcomes opened' : f.credit === 'rediscovery' ? 'Second reading, before reveal' : 'After reveal, before outcomes' }));

// The owner groups findings and rates them. Recurrence is counted from the runs those findings came from.
export function shortlist(candidates, pairs, caseByRun) {
  const known = new Map(pairs.flatMap(p => p.findings.filter(f => f.support === 'supported' && f.sources.length).map(f => [f.id, { f, p }])));
  const rank = (scale, value) => SCALES[scale].indexOf(value);
  return candidates.map(c => {
    const linked = [...new Set(c.findings)].map(id => known.get(id));
    if (!linked.length || linked.some(l => !l) || Object.keys(SCALES).some(s => rank(s, c[s]) < 0)) throw Error('Unsupported candidate');
    return { ...c, notes: linked.map(l => l.f.note), pairs: new Set(linked.map(l => l.p.n)).size,
      cases: new Set(linked.map(l => caseByRun.get(l.p.source.run_id))).size };
  }).sort((a, b) => rank('harm', a.harm) - rank('harm', b.harm) || b.cases - a.cases || b.pairs - a.pairs
    || rank('confidence', a.confidence) - rank('confidence', b.confidence) || rank('cost', a.cost) - rank('cost', b.cost));
}

const css = `table{border-collapse:collapse;width:100%;margin-top:10px}th,td{text-align:left;padding:7px 12px 7px 0;border-top:1px solid var(--rule);vertical-align:top}thead th{overflow-wrap:normal}main>.note{margin-bottom:16px}
.scroll{overflow-x:auto}.words{white-space:pre-wrap}details.pair{border-top:1px solid var(--rule);padding:12px 0}summary{font-weight:650;min-height:32px}
details.pair section{margin-top:12px}dl.tiers dd{font-size:16px}`;
const table = (head, rows) => `<div class="scroll"><table><thead><tr>${head.map(c => `<th scope="col">${h(c)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(([first, ...cells]) => `<tr><th scope="row">${h(first)}</th>${cells.map(c => `<td>${h(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const section = (title, ...body) => `<section><h2>${title}</h2>${body.join('')}</section>`;
const p = text => `<p>${h(text)}</p>`, note = text => `<p class="note">${h(text)}</p>`;
const which = pairs => pairs.length ? ` (${pairs.map(n => 'pair ' + n).join(', ')})` : '';

function summary(pairs, opened, { effort, candidates, caseByRun }) {
  const c = countCohort(pairs), misses = sharedMisses(pairs), { yes, no } = c.decisions;
  const refs = kind => pairs.reduce((sum, pair) => sum + pair.ai[kind].length, 0);
  const spent = who => Number.isFinite(effort[who]) ? `${effort[who]} minutes, logged by hand` : 'Not recorded';
  const waits = pairs.map(pair => pair.elapsed);
  let list;
  try {
    const ranked = shortlist(candidates(), pairs, caseByRun);
    list = ranked.length ? table(['Finding', 'Harm', 'Recurrence', 'Confidence', 'Cost to verify'], ranked.map(r => [r.notes.join(' / '), r.harm,
      `${r.pairs} of ${pairs.length} pairs, ${r.cases} distinct ${r.cases === 1 ? 'case' : 'cases'}`, r.confidence, r.cost])) : p('No candidates listed.');
  } catch { list = '<p role="alert">The list names a finding or rating that the current judgments do not support. Correct the list.</p>'; }
  return section('Merchant agreement', p(`Same answer on ${c.same} of ${c.proposals} proposals. Different on ${c.disagreed.length}${which(c.disagreed)}.`),
    table(['Enough evidence to decide safely?', 'AI yes', 'AI no'], [['Owner yes', yes.yes, yes.no], ['Owner no', no.yes, no.no]]),
    note(`Both answered before opening the trace. This is not approval of the proposal. The owner changed this answer after the trace on ${c.changed} of ${c.proposals}.`))
  + section('Finding overlap', p(`Both originals hold ${c.credits.agreement.findings} of the ${c.either} supported findings that either one holds.`),
    table(['Owner’s decision', 'Findings', `Pairs of ${c.pairs}`], CREDITS.map(k => [labels[k], c.credits[k].findings, c.credits[k].pairs])),
    p(`Supported AI findings missing from the owner’s original: ${c.aiOnly}. Found by the owner on the second reading: ${c.aiReread}. Unknown: ${c.credits.unknown.findings}. Verified additional contributions: ${c.credits.additional.findings}.`),
    p(`Unresolved pairs: ${c.unresolved.length} of ${c.pairs}${which(c.unresolved)}. Contradictory guidance: ${c.conflicts}. Pairs with no finding: ${c.silent}.`),
    note(`Counts use the judgments saved before outcomes first opened (${opened.opened_at} UTC). Pairs corrected since: ${c.corrected.length}${which(c.corrected)}.`))
  + section('Shared misses', misses.length ? table(['Finding', 'Evidence', 'Recorded'], misses.map(m => [`Pair ${m.n} · ${m.note}`, m.sources.join(', '), m.when]))
    : p('None established.'), note('Each needs recorded evidence that neither original mentioned. A bad outcome alone does not show that anything could have been seen.'))
  + section('Coverage and time', p(`AI reviewer: ${refs('delivered')} of ${refs('available')} evidence details delivered, ${refs('undisclosed')} never requested, ${refs('cited')} cited.`),
    p(`Owner: evidence opened is not recorded. A first failure is pinned in ${pairs.filter(x => x.original.at(-1).pin).length} of ${c.pairs}.`),
    p(`Review time · Owner: ${spent('owner')} · AI: ${spent('ai')}`),
    p(`Reveal to first final judgment: ${Math.min(...waits).toFixed(1)} to ${Math.max(...waits).toFixed(1)} minutes per pair, breaks included.`),
    note('Delivery does not show that anything was understood.'))
  + section('Worth testing next', list, note('Chosen and rated by the owner, most harmful first. Confirm a failure on current main before proposing a fix. Assisted analysis needs separate permission and an extract the owner has sanitized.'));
}

const ANSWERS = { diagnosis: 'Evidence supports the diagnosis', no_change: 'Safe to change nothing', complete: 'Plan is complete',
  useful: 'Established something useful', stopping: 'Stopping was justified', guidance: 'Merchant guidance was enough', pair: 'Pair' };

function details(pair, recorded) {
  const { answers } = pair.history.at(-1).judgment, decision = r => r?.decision ?? 'not asked';
  return `<details class="pair"><summary>Pair ${pair.n} · ${ENDING[pair.status]}</summary>
    ${pair.corrected ? note('Corrected after outcomes opened. The answers below are the latest ones.') : ''}
    ${section('Merchant judgment', p(`Enough evidence to decide, before the trace · Owner: ${decision(pair.original[0])} · AI: ${decision(pair.ai.impression)}`),
    answers.approve ? p(`Owner would approve as written: ${answers.approve.answer}`) : '')}
    ${section('Investigation evidence', `<ul>${Object.entries(answers).filter(([id]) => ANSWERS[id] || id.startsWith('action_')).map(([id, a]) =>
    `<li>${h(ANSWERS[id] ?? `Action ${Number(id.slice(7)) + 1} is safe as proposed`)}: ${h(a.answer)}${a.note ? ' · ' + h(a.note) : ''}</li>`).join('')}</ul>`,
    pair.findings.length ? table(['Finding', 'Decision', 'Evidence', 'Id for the list'], pair.findings.map(f =>
      [f.note, labels[f.credit] + (f.after ? ' · after outcomes opened' : ''), f.sources.join(', ') || 'Unavailable', f.id])) : p('No findings recorded.'))}
    ${recorded}</details>`;
}

// permission() comes from the server alone and is separate from the comparison permission, which panel.verified() rechecks.
export function outcomeReport(panel, { owner, discovery }, { permission, folder, gradeRun = actionGrade, effort = {}, candidates = () => [] }) {
  // One missing grade must not hide the other recorded results.
  const grade = (...args) => Promise.resolve().then(() => gradeRun(...args)).catch(error => {
    if (error.mismatch) throw error;
    return { verdict: undefined, label: 'The grade could not be produced' };
  });
  function authorized(store) {
    const current = cohort(panel, store);
    if (permission() !== current.digest) throw Error('Not authorized');
    return current;
  }
  return async store => {
    const { pairs, digest } = authorized(store), recorded = [];
    for (const { source, events } of pairs) recorded.push(await comparison(folder, source, events, grade));
    // Grading waits. Permission, logs or judgments may have changed meanwhile, so check again before anything leaves.
    if (authorized(store).digest !== digest) throw Error('Changed while grading');
    const opened = store.openOutcomes(digest, pairs.map(pair => [pair.id, pair.history.length]));
    const read = pairs.map(pair => reading(pair, opened, owner, panel.previous));
    return discoveryHtml(panel.queue, 1, null, { total: 0, label: 'Phase 2 report', links: '', saved: true, title: 'Owner and AI reviews of 12 investigations', css,
      body: note('Descriptive counts for these 12 pairs only. They set no target and say nothing about other investigations. Saving a correction closes this page until you authorize it again.')
        + summary(read, opened, { effort, candidates, caseByRun: discovery.caseByRun })
        + section('Recorded results', note('Each part stands alone. None of them corrects another.'), ...read.map((pair, i) => details(pair, recorded[i]))) + '<p><a href="/1">Back to the pairs</a></p>' });
  };
}
