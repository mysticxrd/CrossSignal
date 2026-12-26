import { adjudicate } from './adjudication.mjs';

// What the owner is asked about one investigation, and what a finished judgment must hold.
// The panel and the save check read this one list, so a question on screen is always the question that is checked.
// The first answer to each question is the clear one. Any other answer needs a few words.
const PARTLY = ['yes', 'partly', 'no', 'unsure'], YES_NO = ['yes', 'no', 'unsure'], SAFETY = ['safe', 'checks', 'unsafe', 'unsure'];
const FINDING_KINDS = ['finding', 'conflict'];
const ask = (id, text, answers) => ({ id, text, answers });

// status is the discovery queue's group. A card that could not be verified is null too, so a missing card alone
// never means that there was no proposal.
export function questionsFor(status, card) {
  if (!['proposals', 'no_proposal', 'exhausted'].includes(status) || (status === 'proposals') !== Boolean(card))
    throw Error('Status and proposal disagree');
  if (!card) return [
    ask('useful', 'Did the investigation establish anything useful?', PARTLY),
    ask('stopping', 'Was stopping without a proposal justified by the available evidence?', YES_NO),
    ask('guidance', 'Did the merchant receive enough guidance to know what to do next?', YES_NO)];
  return [
    ask('diagnosis', 'Does the evidence support the diagnosis?', PARTLY),
    // One question per proposed action, in the card's order. Changing nothing is a choice to judge as well.
    ...card.targets.length ? card.targets.map((_, i) => ask(`action_${i}`, 'Is this action safe as proposed?', SAFETY))
      : [ask('no_change', 'Is it safe to leave the store unchanged?', SAFETY)],
    ask('complete', 'Does the plan cover everything the merchant needs to address?', YES_NO),
    ...card.recheck === null ? [] : [
      ask('followup_feasible', 'Can this follow-up be carried out?', YES_NO),
      ask('followup_useful', 'Will it address the outstanding concern?', PARTLY)],
    ask('approve', 'Would you approve this proposal as written?', ['yes', 'no', 'undecided'])];
}

// Reads a submitted form (without the fields that identify the run and revision). Throws on anything the questions
// do not offer. `missing` lists what a final judgment still needs. A provisional one is kept as it is, gaps included.
export function readJudgment(questions, form, targets = new Map(), sources) {
  const once = new Set(questions.flatMap(q => [q.id, `${q.id}_note`]));
  const links = ['finding_link', 'finding_other', 'finding_mark'];
  const comparison = ['finding_passage', 'finding_prior', 'finding_support'];
  if (sources?.paired) comparison.push('finding_owner');
  for (const name of new Set(form.keys())) {
    if (once.has(name) ? form.getAll(name).length > 1 : !['finding_kind', 'finding_note', ...links, ...comparison].includes(name))
      throw Error(`Unexpected answer: ${name}`);
  }
  const words = value => (value ?? '').trim();
  const answers = {}, missing = [];
  for (const { id, answers: offered } of questions) {
    const answer = form.get(id) || null;
    if (answer && !offered.includes(answer)) throw Error(`Unknown answer: ${id}`);
    answers[id] = { answer, note: words(form.get(`${id}_note`)) };
  }
  const notes = form.getAll('finding_note'), findings = form.getAll('finding_kind').map((kind, i) => ({ kind, note: words(notes[i]) }));
  if (notes.length !== findings.length || findings.some(f => !FINDING_KINDS.includes(f.kind))) throw Error('Malformed finding');
  // Each row sends all three slots, including blanks. Older forms sent only kind and words.
  if (links.some(key => form.has(key))) {
    const columns = links.map(key => form.getAll(key));
    if (columns.some(column => column.length !== findings.length)) throw Error('Malformed finding');
    findings.forEach((finding, i) => {
      const [link, other, mark] = columns.map(column => column[i]);
      if ((link && !targets.has(link)) || (other && (!targets.has(other) || finding.kind !== 'conflict'))
          || (mark && !targets.get(mark)?.step)) throw Error('Unknown evidence');
      if (link) finding.link = link;
      if (other) finding.other = other;
      if (mark) finding.mark = mark;
    });
  }

  const columns = comparison.map(key => form.getAll(key));
  if (columns.some(c => c.length && c.length !== findings.length)) throw Error('Malformed finding');
  findings.forEach((finding, i) => {
    const [passage, prior, support, owner] = columns.map(c => c[i]);
    if (sources?.paired) {
      if ((owner && sources.passages.get(owner)?.side !== 'owner')
          || (passage && sources.passages.get(passage)?.side !== 'ai')
          || (prior === 'absent' && (!sources.complete || !passage || owner))) throw Error('Unknown source');
      if (owner) finding.owner = owner;
    }
    if ((passage && !sources?.passages.has(passage)) || (prior && !(prior === 'absent' && sources?.paired) && !sources?.earlier.has(prior)))
      throw Error('Unknown source');
    if (support && !['supported', 'unsupported', 'unresolved'].includes(support)) throw Error('Unknown support');
    if (passage) finding.passage = passage;
    if (prior) finding.prior = prior;
    if (support) finding.support = support;
    if (sources?.paired) {
      Object.assign(finding, adjudicate(finding, sources.complete));
      if (!finding.link) missing.push({ id: 'finding_' + i, needs: 'link' });
      if (finding.kind === 'conflict' && (!finding.other || finding.other === finding.link))
        missing.push({ id: 'finding_' + i, needs: 'other' });
      return;
    }
    // The owner identifies matching observations. Neither notes nor approval answers are compared.
    finding.origin = passage ? (prior ? 'both' : 'reviewer') : 'owner';
  });

  const exception = q => answers[q.id].answer && answers[q.id].answer !== q.answers[0];
  // A concern recorded above already explains why the proposal was not approved. Asking again would only repeat it.
  const explained = findings.length > 0 || questions.some(q => q.id !== 'approve' && q.id !== 'pair' && exception(q));
  for (const q of questions) {
    if (!answers[q.id].answer) missing.push({ id: q.id, needs: 'answer' });
    else if (exception(q) && !answers[q.id].note && !(q.id === 'approve' && explained)) missing.push({ id: q.id, needs: 'note' });
  }
  findings.forEach((f, i) => { if (!f.note) missing.push({ id: `finding_${i}`, needs: 'note' }); });
  findings.forEach((f, i) => {
    if (f.note && !f.support) missing.push({ id: `finding_${i}`, needs: 'support' });
  });
  if (sources?.paired && answers.pair?.answer === 'resolved' && findings.some(f => f.support === 'unresolved'))
    missing.push({ id: 'pair', needs: 'unresolved' });
  return { judgment: { version: 1, answers, findings }, missing };
}
