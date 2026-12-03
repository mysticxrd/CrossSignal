// Ticket 13: one code policy's run on one case, through the same runner as a model's run (runCase: admission, header,
// loop, one restart of a void run), on the real toolset and the simulator, decided and graded as a model's run is.
// The ledger is a fresh one in `dir` with a ceiling of zero and a run cap of zero, so a code run is admitted but any
// send that tried to spend would stop at spend_ceiling_reached; the shared ledger is never opened.
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { decide, fixedRule, pricedProposal } from './approval.mjs';
import { openCaseClock } from './clock.mjs';
import { NO_CONTROLS } from './controls.mjs';
import { CODE_KEY, codeCard, codeProvider } from './code-provider.mjs';
import { grade } from './grader/grade.mjs';
import { LOOP_CAPS } from './loop.mjs';
import { Admission, runCase } from './run.mjs';
import { verifyChain } from './run-log.mjs';
import { openSimulator } from './simulator.mjs';
import { triggerRecord } from './trigger.mjs';
import { ist } from './tools/core.mjs';
import { TOOLSET } from './tools/index.mjs';

// The trigger record's gap at the case's frozen "now", which the policy's rupees_over_gap escalation compares with.
function gapAt(world, now) {
  const record = JSON.parse(triggerRecord(world, now));
  requireThat(record.now === now, `code run: the trigger does not cross at ${now}`);
  return record.gap_paise;
}

// What a code run logs as its system prompt: a code run has none, so this names the policy that took the turns.
const system = name => `No model: the turns are code, the ${name} policy (e1/checklist.mjs).`;

// Runs policy `name` on case `id` and returns the case's outcome, the last loop result, the graded verdict and the
// path of the log that counts. A proposed run is priced and decided by the eval's fixed rule (section 5 decision 3),
// as every eval run is; nothing executes it yet (the executor is ticket 18), so its stamp has every tier not run.
// Each call writes into a fresh folder under `dir`, so a policy runs on a case again without meeting its last run.
// `caps` replaces the loop's caps, for tests only.
export async function codeRun({ name, policy, id, world, key, dir: parent, caps = LOOP_CAPS }) {
  const runId = `${name}-${id}`, card = codeCard(name), dir = mkdtempSync(join(parent, `${runId}-`));
  const budget = new OrderBudget(join(dir, `${runId}.budget.sqlite`), 0);
  const sims = [];
  try {
    let sim = null;
    const open = attempt => {
      const clock = openCaseClock({ world, now: key.now });
      sim = openSimulator({ world, journal: join(dir, `${runId}-${attempt}.sim.jsonl`), clock: clock.now });
      sims.push(sim);
      return { toolset: TOOLSET, clock, backend: sim.backend, stateHash: sim.stateHash, system: system(name),
        trigger: { alert: 'store_revenue_dip', now: ist(key.now) },
        fetchImpl: codeProvider(card, policy).fetchImpl };
    };
    const header = { world: 'simulated', world_version: key.world_version, case_id: key.case_id };
    const out = await runCase({ admission: new Admission(budget, { runMicros: 0, provider: card.provider }), dir, runId, header, open,
      card, key: CODE_KEY, caps, providerWait: async () => {} });
    const path = out.runs.at(-1)?.path ?? null;
    if (out.log) {
      // The log is ours until closed: a throw while pricing or deciding closes it crashed, as the crash closer would.
      let status = 'crashed';
      try {
        const priced = await pricedProposal(out.result.proposal, { backend: sim.backend, gapPaise: gapAt(world, key.now) });
        await decide({ log: out.log, header: { ...header, run_id: out.runs.at(-1).run_id }, priced, backend: sim.backend, controls: NO_CONTROLS,
          stateHash: sim.stateHash, by: fixedRule(priced) });
        status = 'proposed';
      } finally {
        out.log.append('stamp', { status, landed: `not_run(${status})`, fixed: `not_run(${status})`, realised: `not_run(${status})` });
        out.log.close(status, { calls: out.result.calls, turns: out.result.turns, spent_micros: out.result.spent_micros });
      }
    }
    const verdict = path && await grade({ events: verifyChain(readFileSync(path, 'utf8')).events, key, world });
    return { outcome: out.outcome, result: out.result, path, verdict };
  } finally {
    for (const s of sims) s.close();
    budget.close();
  }
}
