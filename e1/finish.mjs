// Ticket 20a: what follows a proposed run, shared by a code run (e1/code-run.mjs) and the batch runner (e1/batch.mjs),
// so the offline proof and a batch close a proposed run the same way. A proposed run is priced and decided by the
// eval's fixed rule (section 5 decision 3); an approved proposal is executed under `controls`, and the verifier
// re-reads the world against the snapshot kept as execution starts, with the simulator's state oracle, and stamps
// landed (tickets 19b and 19c).
import { readFileSync } from 'node:fs';
import { requireThat } from '../db/benchmark/contracts.mjs';
import { decide, fixedRule, pricedProposal } from './approval.mjs';
import { execute } from './executor.mjs';
import { closeNotRun, verifyChain } from './run-log.mjs';
import { triggerRecord } from './trigger.mjs';
import { closeVerified, keepSnapshot, snapshotWorld, verifyLanded } from './verifier.mjs';
import { watchResult } from './watch.mjs';

// The trigger record's gap at the case's frozen "now", which the policy's rupees_over_gap escalation compares with.
export function gapAt(world, now) {
  const record = JSON.parse(triggerRecord(world, now));
  requireThat(record.now === now, `finish: the trigger does not cross at ${now}`);
  return record.gap_paise;
}

// Closes the proposed run that runCase returned open (`out.log`, the only holder of its writer lock), on simulator
// `sim`, whose case clock is `clock`. The decision binds the header as the log holds it (its line 0), so a restart's `restart_of` reaches the
// controls and the approval: `controlsFor(header)` gives the stop and the switch that approval and execution read
// (ticket 20c), built inside the guard below, so a header the controls refuse closes the run too. `fields` go on the
// `closed` line. Returns the executor's result, or null when nothing
// was approved. A run whose operations landed as verified, or whose proposal has no effects, is then watched (ticket 22a):
// the clock moves 48 h on, which no read after it needs. A demo session (ticket 27b) passes `watch: false`, since its
// clock moves by hand and it watches after the run closes, and `gapPaise`, its dip's gap, for `key`. The log is ours until closed: a throw while pricing,
// deciding, executing, verifying or watching closes it crashed, as the crash closer would.
export async function finishProposed({ out, sim, clock, world, key, controlsFor, fields, watch = true, gapPaise = null, prepared = null, by = null }) {
  const path = out.runs.at(-1).path;
  const events = () => verifyChain(readFileSync(path, 'utf8')).events;
  let closed = false, execution = null;
  try {
    const { backend, stateHash } = sim, { proposal } = out.result, header = events()[0], controls = controlsFor(header);
    const priced = prepared?.priced ?? await pricedProposal(proposal, { backend, gapPaise: gapPaise ?? gapAt(world, key.now) });
    const decisionBy = prepared ? by : fixedRule(priced);
    requireThat(decisionBy, 'finish: a pending proposal needs a decision');
    const decision = await decide({ log: out.log, header, priced, backend, controls, stateHash, by: decisionBy, pricedEvent: prepared?.event });
    const before = decision.approved ? keepSnapshot(out.log, await snapshotWorld(backend, { stateHash }), events()) : null;
    if (decision.approved) execution = await execute({ log: out.log, events: events(), proposal, backend, controls });
    // An interrupted session execution has an unresolved intent. A crashed log can retain that uncertainty.
    if (prepared && execution?.status === 'interrupted') {
      closed = true;
      closeNotRun(out.log, 'crashed', fields);
      return execution;
    }
    const verification = await verifyLanded({ events: events(), before, backend, oracle: sim.stateOracle });
    // Nothing landed counts as "none to land" only when the approved proposal has no effects (no cause, or a wait):
    // a fix refused, or stopped before its first operation, never reached the store, and its fixed stays not run.
    const noEffects = priced.proposal.effects.length === 0;
    const watched = watch && (verification.landed === 'verified' || (verification.landed === 'not_run(nothing_landed)' && noEffects))
      ? await watchResult({ backend, clock, events: events(), calendar: world.calendar }) : null;
    // From here the log closes through the verifier, so a throw inside it is never covered by a second stamp.
    closed = true;
    closeVerified(out.log, verification, fields, watched);
  } finally {
    if (!closed) {
      closeNotRun(out.log, 'crashed', fields);
    }
  }
  return execution;
}
