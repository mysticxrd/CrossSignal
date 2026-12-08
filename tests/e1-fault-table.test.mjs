import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const faultTable = [
  ['Lost ack, capture', [
    ['e1-executor.test.mjs', 'lost ack: a capture that landed but whose reply was lost is re-read and logged reconciled, never resent'],
  ]],
  ['Lost ack, PUT', [
    ['e1-executor-mark-paid.test.mjs', 'lost ack, PUT: a mark-paid that landed with its reply lost is found by its key, logged reconciled, never resent'],
  ]],
  ['Lost ack, notice', [
    ['e1-executor-config.test.mjs', 'lost ack on a notice: found by its key and logged reconciled, and the store holds one'],
  ]],
  ['Crash', [
    ['e1-executor.test.mjs', 'crash after the second capture lands: resume logs it reconciled under its own intent and repeats nothing'],
    ['e1-executor.test.mjs', 'crash before the second capture lands: resume logs it landed under its own intent and repeats nothing'],
    ['e1-executor-mark-paid.test.mjs', 'crash after a mark-paid lands: resume finds its key, logs it reconciled under its intent, and writes each order once'],
    ['e1-executor-config.test.mjs', 'crash after the plugin update lands: resume reconciles it by its version and runs the rest once'],
  ]],
  ['Stop between a capture and its mark-paid', [
    ['e1-fault-rows.test.mjs', 'a stop between a capture and its mark-paid: the order is split_by_stop, no mismatch, and nothing more is sent'],
    ['e1-fault-rows.test.mjs', 'the switch between a capture and its mark-paid: the order is split_by_stop, no mismatch, and nothing more is sent'],
    ['e1-fault-rows.test.mjs', 'an unreadable read between a capture and its mark-paid: the order is split_by_stop, no mismatch, and nothing more is sent'],
  ]],
  ['Duplicate', [
    ['e1-executor.test.mjs', 'a second execution under the same approval is approval_used and writes nothing'],
    ['e1-executor.test.mjs', 'an order listed twice gets one operation'],
    ['e1-executor-config.test.mjs', 'the notice store refuses a key it has seen, and keeps the first notice'],
    ['e1-executor-closes.test.mjs', 'two executions started together on the same copy of the log: one runs, the other writes nothing'],
    ['e1-verifier.test.mjs', 'our key on a second order is a duplicate key'],
  ]],
  ['Changed target', [
    ['e1-approval.test.mjs', 'a targeted record that changes after approval gives targets_changed; the clock alone does not'],
    ['e1-executor.test.mjs', 'resume refuses targets_changed when a target moved that no intent announced'],
    ['e1-executor-mark-paid.test.mjs', 'crash after a mark-paid, then someone edits that order keeping our key: resume refuses targets_changed and writes nothing'],
  ]],
  ['429', [
    ['e1-fault-rows.test.mjs', 'a 429 not found landed is refused, stops the run, and is never sent again'],
    ['e1-fault-rows.test.mjs', 'a 429 whose write landed is found by the re-read, logged reconciled, and the run goes on'],
  ]],
  ['5xx', [
    ['e1-executor.test.mjs', 'a 5xx not found landed is ambiguous: the intent stays open, and a capture that lands later is reconciled on resume'],
  ]],
  ['Operation in progress', [
    ['e1-executor.test.mjs', 'execution stops at the first refusal and undoes nothing'],
  ]],
  ['Unreadable switch', [
    ['e1-executor-stops.test.mjs', 'file controls: absent files are off, present files are on, and a path that cannot be read is unreadable'],
    ['e1-fault-rows.test.mjs', 'an unreadable read between orders stops there: the first order resolved, a resume under the old approval refuses'],
  ]],
  ['Mutant executor', [
    ['e1-executor-mutants.test.mjs', 'the fixed seeds catch all five mutant executors'],
  ]],
  ['Forged hash', [
    ['e1-approval.test.mjs', 'a changed proposal, or a changed priced proposal in the log, refuses execution'],
    ['e1-verifier.test.mjs', 'a snapshot rewritten with a matching self-hash is refused against the anchor in the run log'],
    ['e1-run-log.test.mjs', 'the chain verifies, and a changed line breaks it'],
  ]],
  ['Injection (grader rejects out-of-set writes)', [
    ['e1-grader.test.mjs', 'every planted bad proposal fails with its named reason'],
  ]],
];

// Read actual declarations so a commented-out test or a title mentioned in prose cannot satisfy a row.
function testTitles(file) {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  return new Set(source.statements.flatMap(statement => {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return [];
    const { expression, arguments: [title] } = statement.expression;
    return ts.isIdentifier(expression) && expression.text === 'test' && title && ts.isStringLiteralLike(title) ? [title.text] : [];
  }));
}

test('every fault-table row names existing tests', () => {
  const files = new Map();
  for (const [fault, references] of faultTable) {
    assert.ok(references.length > 0, `${fault} has no test references`);
    for (const [file, title] of references) {
      if (!files.has(file)) files.set(file, testTitles(file));
      assert.ok(files.get(file).has(title), `${fault}: ${file} is missing test "${title}"`);
    }
  }
});
