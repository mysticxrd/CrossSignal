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
import { execute } from './executor.mjs';
import { grade } from './grader/grade.mjs';
import { LOOP_CAPS } from './loop.mjs';
import { Admission, runCase } from './run.mjs';
import { verifyChain } from './run-log.mjs';
import { openSimulator } from './simulator.mjs';
import { triggerRecord } from './trigger.mjs';
import { ist } from './tools/core.mjs';
import { TOOLSET } from './tools/index.mjs';
import { closeVerified, keepSnapshot, snapshotWorld, verifyLanded } from './verifier.mjs';

// The trigger record's gap at the case's frozen "now", which the policy's rupees_over_gap escalation compares with.
function gapAt(world, now) {
  const record = JSON.parse(triggerRecord(world, now));
  requireThat(record.now === now, `code run: the trigger does not cross at ${now}`);
  return record.gap_paise;
}

// What a code run logs as its system prompt: a code run has none, so this names the policy that took the turns.
const system = name => `No model: the turns are code, the ${name} policy (e1/checklist.mjs).`;

// Runs policy `name` on case `id` and returns the case's outcome, the last loop result, the graded verdict, the
// executor's result (null when nothing was approved), the verification event, the stamp and the path of the log that
// counts. A proposed run is priced and decided by the eval's fixed rule (section 5
// decision 3), as every eval run is; an approved proposal is executed with no stop or switch, and the verifier re-reads
// the world against the snapshot kept as execution starts, with the simulator's state oracle, and stamps landed
// (tickets 19b and 19c).
// Each call writes into a fresh folder under `dir`, so a policy runs on a case again without meeting its last run.
// `rebuild(fix)` builds the case again with a fix, which a config effect needs (openSimulator). `caps` replaces the
// loop's caps, for tests only.
export async function codeRun({ name, policy, id, world, key, rebuild, dir: parent, caps = LOOP_CAPS }) {
  requireThat(typeof rebuild === 'function', 'code run: `rebuild` is required, or a config effect could not land');
  const runId = `${name}-${id}`, card = codeCard(name), dir = mkdtempSync(join(parent, `${runId}-`));
  const budget = new OrderBudget(join(dir, `${runId}.budget.sqlite`), 0);
  const sims = [];
  try {
    let sim = null;
    const open = attempt => {
      const clock = openCaseClock({ world, now: key.now });
      sim = openSimulator({ world, journal: join(dir, `${runId}-${attempt}.sim.jsonl`), clock: clock.now, rebuild });
      sims.push(sim);
      return { toolset: TOOLSET, clock, backend: sim.backend, stateHash: sim.stateHash, system: system(name),
        trigger: { alert: 'store_revenue_dip', now: ist(key.now) },
        fetchImpl: codeProvider(card, policy).fetchImpl };
    };
    const header = { world: 'simulated', world_version: key.world_version, case_id: key.case_id };
    const out = await runCase({ admission: new Admission(budget, { runMicros: 0, provider: card.provider }), dir, runId, header, open,
      card, key: CODE_KEY, caps, providerWait: async () => {} });
    const path = out.runs.at(-1)?.path ?? null;
    const events = () => verifyChain(readFileSync(path, 'utf8')).events;
    if (out.log) {
      const fields = { calls: out.result.calls, turns: out.result.turns, spent_micros: out.result.spent_micros };
      // The log is ours until closed: a throw while pricing, deciding, executing or verifying closes it crashed, as
      // the crash closer would.
      let closed = false, execution = null;
      try {
        const { backend, stateHash } = sim, { proposal } = out.result;
        const priced = await pricedProposal(proposal, { backend, gapPaise: gapAt(world, key.now) });
        const decision = await decide({ log: out.log, header: { ...header, run_id: out.runs.at(-1).run_id }, priced, backend, controls: NO_CONTROLS,
          stateHash, by: fixedRule(priced) });
        const before = decision.approved ? keepSnapshot(out.log, await snapshotWorld(backend, { stateHash }), events()) : null;
        if (decision.approved) execution = await execute({ log: out.log, events: events(), proposal, backend, controls: NO_CONTROLS });
        const verification = await verifyLanded({ events: events(), before, backend, oracle: sim.stateOracle });
        // From here the log closes through the verifier, so a throw inside it is never covered by a second stamp.
        closed = true;
        closeVerified(out.log, verification, fields);
      } finally {
        if (!closed) {
          out.log.append('stamp', { status: 'crashed', landed: 'not_run(crashed)', fixed: 'not_run(crashed)', realised: 'not_run(crashed)' });
          out.log.close('crashed', fields);
        }
      }
      out.execution = execution;
    }
    const logged = path && events();
    const verdict = logged && await grade({ events: logged, key, world });
    const last = type => (logged ? logged.findLast(e => e.type === type) ?? null : null);
    return { outcome: out.outcome, result: out.result, path, verdict, execution: out.execution ?? null, verification: last('verification'), stamp: last('stamp') };
  } finally {
    for (const s of sims) s.close();
    budget.close();
  }
}
