// Ticket 13: one code policy's run on one case, through the same runner as a model's run (runCase: admission, header,
// loop, one restart of a void run), on the real toolset and the simulator, decided and graded as a model's run is.
// The ledger is a fresh one in `dir` with a ceiling of zero and a run cap of zero, so a code run is admitted but any
// send that tried to spend would stop at spend_ceiling_reached; the shared ledger is never opened.
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { OrderBudget } from '../order-recovery/budget.mjs';
import { openCaseClock } from './clock.mjs';
import { NO_CONTROLS } from './controls.mjs';
import { CODE_KEY, codeCard, codeProvider } from './code-provider.mjs';
import { finishProposed } from './finish.mjs';
import { grade } from './grader/grade.mjs';
import { LOOP_CAPS } from './loop.mjs';
import { Admission, runCase } from './run.mjs';
import { verifyChain } from './run-log.mjs';
import { openSimulator } from './simulator.mjs';
import { ist } from './tools/core.mjs';
import { TOOLSET } from './tools/index.mjs';

// What a code run logs as its system prompt: a code run has none, so this names the policy that took the turns.
const system = name => `No model: the turns are code, the ${name} policy (e1/checklist.mjs).`;

// Runs policy `name` on case `id` and returns the case's outcome, the last loop result, the graded verdict, the
// executor's result (null when nothing was approved), the verification event, the stamp and the path of the log that
// counts. A proposed run is closed by finishProposed (e1/finish.mjs), as a batch's is, with no stop or switch.
// Each call writes into a fresh folder under `dir`, so a policy runs on a case again without meeting its last run.
// `rebuild(fix)` builds the case again with a fix, which a config effect needs (openSimulator). `caps` replaces the
// loop's caps, and `controlsFor` the stop and switch an execution reads (none by default), for tests only.
export async function codeRun({ name, policy, id, world, key, rebuild, dir: parent, caps = LOOP_CAPS, controlsFor = () => NO_CONTROLS }) {
  requireThat(typeof rebuild === 'function', 'code run: `rebuild` is required, or a config effect could not land');
  const runId = `${name}-${id}`, card = codeCard(name), dir = mkdtempSync(join(parent, `${runId}-`));
  const budget = new OrderBudget(join(dir, `${runId}.budget.sqlite`), 0);
  const sims = [];
  try {
    let sim = null, clock = null;
    const open = attempt => {
      clock = openCaseClock({ world, now: key.now });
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
      out.execution = await finishProposed({ out, sim, clock, world, key, controlsFor, fields });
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
