// Tickets 20a and 20b: a batch of development cases run by the oracle policy on the code provider, so a batch goes through the
// real loop, approval, executor and verifier with nothing sent and nothing spent. Shared by the batch tests and the
// child process they start (e1-batch-child.mjs).
import { readFileSync } from 'node:fs';
import { loadDaily } from '../../db/benchmark/ga4-daily.mjs';
import { runBatch } from '../../e1/batch.mjs';
import { buildCase } from '../../e1/case.mjs';
import { CODE_KEY, codeCard, codeProvider } from '../../e1/code-provider.mjs';
import { oracleProposal } from '../../e1/grader/grade.mjs';
import { loadPriceCard } from '../../e1/price-card.mjs';
import { OrderBudget } from '../../order-recovery/budget.mjs';
import { keysPath } from '../../scripts/run-e1-world-report.mjs';
import { methods } from '../../scripts/verify-e1.mjs';
import { stubProvider } from './e1-stub-provider.mjs';

export const card = codeCard('oracle');
export const SYSTEM = 'No model: the turns are code, the oracle policy (scripts/verify-e1.mjs).';

// The first `n` development cases, built as verify:e1 builds them; with `acting`, only cases whose oracle proposal
// has effects, so its execution writes to the world.
export function devCases(n, { acting = false } = {}) {
  const rows = loadDaily();
  const keyed = JSON.parse(readFileSync(keysPath, 'utf8')).cases.filter(c => !acting || oracleProposal(c.key).effects.length > 0);
  return keyed.slice(0, n).map(c => {
    const spec = { ...c.spec, rows };
    delete spec.from;
    return { id: c.id, key: c.key, world: buildCase(spec), rebuild: fix => buildCase({ ...spec, fix }) };
  });
}

// Runs batch `batch` of `cases` under the oracle (its turns, on `card`, the oracle's unless a test names another) on a ledger at `ledger` (ceiling 0: a code run spends nothing).
export async function oracleBatch({ batch = 'b1', cases, repeats = 2, dir, lockPath, ledger, system = SYSTEM, card: runCard = card, onLocked, onFinished }) {
  const budget = new OrderBudget(ledger, 0), byId = new Map(cases.map(c => [c.id, c]));
  try {
    return await runBatch({ batch, cases, repeats, card: runCard, system, apiKey: CODE_KEY, budget, runMicros: 0, dir, lockPath, onLocked, onFinished,
      fetchFor: ({ caseId }) => codeProvider(runCard, methods(byId.get(caseId).key).oracle).fetchImpl });
  } finally {
    budget.close();
  }
}

// Ticket 20b: the same oracle proposals sent through the stub provider on the real price card, so every send reserves
// and settles a non-zero cost in the ledger at `ledger` (a $25 ceiling, nothing leaves the process). `fetchWrap` wraps
// each attempt's fetch, given the attempt ({ caseId, repeat, runId, attempt }), and `onJournaled` reaches every
// simulator, for a child that stops dead at a send or a write and for tests that act mid-execution.
export const STUB_CARD = loadPriceCard('deepseek-v4.1-flash-1017');
export const STUB_KEY = 'stub-key-not-real-0123456789';
export const STUB_SYSTEM = 'Stub model: one turn, the oracle proposal (tests/helpers/e1-batch-case.mjs).';
export async function stubBatch({ batch = 'b1', cases, repeats = 2, dir, lockPath, ledger, fetchWrap = f => f, onJournaled }) {
  const budget = new OrderBudget(ledger, 25_000_000), byId = new Map(cases.map(c => [c.id, c]));
  try {
    return await runBatch({ batch, cases, repeats, card: STUB_CARD, system: STUB_SYSTEM, apiKey: STUB_KEY, budget, dir, lockPath, onJournaled,
      fetchFor: run => fetchWrap(stubProvider(STUB_CARD, [{ calls: [['propose', oracleProposal(byId.get(run.caseId).key)]] }]).fetchImpl, run) });
  } finally {
    budget.close();
  }
}
