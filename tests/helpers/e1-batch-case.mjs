// Ticket 20a: a batch of development cases run by the oracle policy on the code provider, so a batch goes through the
// real loop, approval, executor and verifier with nothing sent and nothing spent. Shared by the batch tests and the
// child process they start (e1-batch-child.mjs).
import { readFileSync } from 'node:fs';
import { loadDaily } from '../../db/benchmark/ga4-daily.mjs';
import { runBatch } from '../../e1/batch.mjs';
import { buildCase } from '../../e1/case.mjs';
import { CODE_KEY, codeCard, codeProvider } from '../../e1/code-provider.mjs';
import { OrderBudget } from '../../order-recovery/budget.mjs';
import { keysPath } from '../../scripts/run-e1-world-report.mjs';
import { methods } from '../../scripts/verify-e1.mjs';

export const card = codeCard('oracle');
export const SYSTEM = 'No model: the turns are code, the oracle policy (scripts/verify-e1.mjs).';

// The first `n` development cases, built as verify:e1 builds them.
export function devCases(n) {
  const rows = loadDaily();
  return JSON.parse(readFileSync(keysPath, 'utf8')).cases.slice(0, n).map(c => {
    const spec = { ...c.spec, rows };
    delete spec.from;
    return { id: c.id, key: c.key, world: buildCase(spec), rebuild: fix => buildCase({ ...spec, fix }) };
  });
}

// Runs batch `batch` of `cases` under the oracle (its turns, on `card`, the oracle's unless a test names another) on a ledger at `ledger` (ceiling 0: a code run spends nothing).
export async function oracleBatch({ batch = 'b1', cases, repeats = 2, dir, lockPath, ledger, system = SYSTEM, card: runCard = card, onLocked }) {
  const budget = new OrderBudget(ledger, 0), byId = new Map(cases.map(c => [c.id, c]));
  try {
    return await runBatch({ batch, cases, repeats, card: runCard, system, apiKey: CODE_KEY, budget, runMicros: 0, dir, lockPath, onLocked,
      fetchFor: ({ caseId }) => codeProvider(runCard, methods(byId.get(caseId).key).oracle).fetchImpl });
  } finally {
    budget.close();
  }
}
