// Ticket 27b: a session's `investigate` port on a code policy (e1/code-provider.mjs), through the same runner as an
// eval run (runCase: admission, header, loop, one restart of a void run), on the real toolset and the session's own
// simulator and clock. `budget` is a ledger the caller owns; code runs settle at zero, so a ceiling of zero admits
// them. A model's port is the same with a price card and a fetch (ticket 28).
import { CODE_KEY, codeCard, codeProvider } from './code-provider.mjs';
import { LOOP_CAPS } from './loop.mjs';
import { Admission, runCase } from './run.mjs';
import { ist } from './tools/core.mjs';
import { TOOLSET } from './tools/index.mjs';

export function codeInvestigator({ name, policy, budget }) {
  const card = codeCard(name), admission = new Admission(budget, { runMicros: 0, provider: card.provider });
  const system = `No model: the turns are code, the ${name} policy.`;
  const investigate = ({ runId, clock, dir, sim, world, restart }) => runCase({
    admission, dir, runId, restart, header: { world: 'simulated', world_version: world.version.id },
    // A void restart opens again on the same session clock, at the hour the first attempt left it.
    open: () => ({ toolset: TOOLSET, clock, backend: sim.backend, stateHash: sim.stateHash, system,
      trigger: { alert: 'store_revenue_dip', now: ist(clock.now()) }, fetchImpl: codeProvider(card, policy).fetchImpl }),
    card, key: CODE_KEY, caps: LOOP_CAPS, providerWait: async () => {},
  });
  return Object.assign(investigate, { claimed: id => budget.claimed(id) });
}
