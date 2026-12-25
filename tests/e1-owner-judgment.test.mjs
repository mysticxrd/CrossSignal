import assert from 'node:assert/strict';
import test from 'node:test';
import { questionsFor, readJudgment } from '../e1/owner-judgment.mjs';

// Fictional proposals and answers, written for the rules and taken from no recorded investigation.
const target = (type, order_ids = []) => ({ type, order_ids, template: null });
const card = (targets = [target('rollback_deploy'), target('notify', [7])], recheck = null) => ({ targets, recheck });
const wait = card([], 1796373000); // propose only takes a recheck with no effects.
const ids = questions => questions.map(q => q.id);
const clear = questions => Object.fromEntries(questions.map(q => [q.id, q.answers[0]]));
const read = (questions, answers, findings = []) => readJudgment(questions, new URLSearchParams([...Object.entries(answers),
  ...findings.flatMap(([kind, note]) => [['finding_kind', kind], ['finding_note', note], ['finding_support', note ? 'unresolved' : '']])]));
const noProposal = ['useful', 'stopping', 'guidance'];

test('the questions follow what the investigation produced', () => {
  assert.deepEqual(ids(questionsFor('proposals', card())),
    ['diagnosis', 'action_0', 'action_1', 'complete', 'approve']);
  // A proposal to change nothing still has its safety judged, with a recheck or without one.
  assert.deepEqual(ids(questionsFor('proposals', card([]))), ['diagnosis', 'no_change', 'complete', 'approve']);
  assert.deepEqual(ids(questionsFor('proposals', wait)),
    ['diagnosis', 'no_change', 'complete', 'followup_feasible', 'followup_useful', 'approve']);
  for (const status of ['no_proposal', 'exhausted']) assert.deepEqual(ids(questionsFor(status, null)), noProposal);
});

test('a proposal that could not be verified is never judged as if there were none', () => {
  assert.throws(() => questionsFor('proposals', null), /disagree/);
  assert.throws(() => questionsFor('no_proposal', card()), /disagree/);
  assert.throws(() => questionsFor('unreadable', null), /disagree/);
});

test('clear answers need no writing, and every other answer needs a few words', () => {
  let exceptions = 0;
  for (const questions of [questionsFor('proposals', card()), questionsFor('proposals', wait), questionsFor('no_proposal', null)]) {
    assert.deepEqual(read(questions, clear(questions)).missing, []);
    for (const q of questions) for (const answer of q.answers.slice(1)) {
      const answers = { ...clear(questions), [q.id]: answer };
      assert.deepEqual(read(questions, answers).missing, [{ id: q.id, needs: 'note' }], `${q.id} ${answer}`);
      assert.deepEqual(read(questions, { ...answers, [q.id + '_note']: ' \n ' }).missing, [{ id: q.id, needs: 'note' }]);
      const { judgment, missing } = read(questions, { ...answers, [q.id + '_note']: ' Because. ' });
      assert.deepEqual(missing, []);
      assert.deepEqual(judgment.answers[q.id], { answer, note: 'Because.' });
      exceptions++;
    }
  }
  assert.equal(exceptions, 13 + 15 + 7);
});

test('withholding approval needs its own words only when nothing else explains it', () => {
  const questions = questionsFor('proposals', card()), all = clear(questions);
  for (const approve of ['no', 'undecided']) {
    // A remark on a clear answer is not a concern, so it does not explain a refusal.
    assert.deepEqual(read(questions, { ...all, approve, diagnosis_note: 'Well shown.' }).missing, [{ id: 'approve', needs: 'note' }]);
    assert.deepEqual(read(questions, { ...all, approve, action_1: 'checks', action_1_note: 'Test it first.' }).missing, []);
    assert.deepEqual(read(questions, { ...all, approve }, [['conflict', 'It says both to refund and to collect.']]).missing, []);
  }
});

test('mixed judgments keep each part apart, and no answer changes another', () => {
  const both = questionsFor('proposals', card()), still = questionsFor('proposals', wait);
  for (const [name, questions, answers, findings] of [
    ['safe to act, cause unproven', still, { diagnosis: 'partly', diagnosis_note: 'Two periods differ.' }],
    ['useful fix, incomplete plan', both, { complete: 'no', complete_note: 'The source is not addressed.', approve: 'undecided' }],
    ['follow-up possible but beside the point', still,
      { followup_useful: 'no', followup_useful_note: 'It checks something else.', approve: 'no' }, [['finding', 'Too sure of itself.']]],
    ['one action supported, one conditional', both, { action_1: 'checks', action_1_note: 'Only after a test.', approve: 'no' }],
    ['advice that contradicts itself', both, { action_0: 'unsure', action_0_note: 'A check is missing.', approve: 'no' },
      [['conflict', 'Collect and refund the same order.'], ['finding', 'The time is uncertain.']]],
    // The owner may still approve over a concern. Nothing here chooses the verdict for them.
    ['approved despite an unsafe action', both, { action_0: 'unsafe', action_0_note: 'Risky, and worth it.', approve: 'yes' }],
  ]) {
    const given = { ...clear(questions), ...answers }, { judgment, missing } = read(questions, given, findings);
    assert.deepEqual(missing, [], name);
    for (const id of ids(questions))
      assert.deepEqual(judgment.answers[id], { answer: given[id], note: given[id + '_note'] ?? '' }, `${name}: ${id}`);
    assert.deepEqual(judgment.findings, (findings ?? []).map(([kind, note]) => ({ kind, note, support: 'unresolved', origin: 'owner' })), name);
  }
});

test('an unfinished judgment is kept as it stands, with what is missing listed', () => {
  const questions = questionsFor('proposals', card([target('rollback_deploy')]));
  const { judgment, missing } = read(questions, { diagnosis: 'no', action_0_note: 'Come back to this.', complete: '' }, [['finding', '']]);
  assert.deepEqual(judgment, { version: 1, findings: [{ kind: 'finding', note: '', origin: 'owner' }], answers: {
    diagnosis: { answer: 'no', note: '' }, action_0: { answer: null, note: 'Come back to this.' },
    complete: { answer: null, note: '' }, approve: { answer: null, note: '' } } });
  assert.deepEqual(missing, [{ id: 'diagnosis', needs: 'note' }, { id: 'action_0', needs: 'answer' }, { id: 'complete', needs: 'answer' },
    { id: 'approve', needs: 'answer' }, { id: 'finding_0', needs: 'note' }]);
});

test('answers to questions that were not asked are refused, never dropped', () => {
  const questions = questionsFor('proposals', card()), all = clear(questions);
  for (const extra of [{ action_2: 'safe' }, { no_change: 'safe' }, { useful: 'yes' }, { approve: 'partly' }, { diagnosis: 'safe' },
    { finding_kind: 'finding' }, { finding_note: 'No kind.' }, { finding_kind: 'verdict', finding_note: 'x' }])
    assert.throws(() => read(questions, { ...all, ...extra }), JSON.stringify(extra));
  assert.throws(() => readJudgment(questions, new URLSearchParams([...Object.entries(all), ['approve', 'no']])), /approve/);
  // Without a proposal there is nothing to approve and no action to call safe.
  const none = questionsFor('exhausted', null);
  for (const extra of [{ approve: 'yes' }, { action_0: 'safe' }, { diagnosis: 'yes' }])
    assert.throws(() => read(none, { ...clear(none), ...extra }), /Unexpected answer/);
});
