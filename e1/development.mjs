// The development cases (02-evals decision 4; ticket 06) and where no-cause cases may freeze "now" (Fix F10).
// Each case's starts are drawn from its id by a fixed rule; a draw whose case fails the counterfactual check or has
// no answer key is rejected and the next attempt drawn, and the count of rejected draws is kept beside the case, so
// nobody can pick a convenient case by hand. Decision code: no wall clock, no Math.random.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { answerKey } from './answer-key.mjs';
import { DECOYS_FOR, buildCase, counterfactualCheck } from './case.mjs';
import { fromStoreTime, seededRandom } from './world.mjs';

const DAY = 86400;
const span = (window, from, to) => Object.freeze({ window, from: fromStoreTime(from), to: fromStoreTime(to) });
// The baseline crosses in only 5 windows (reports/e1/world.md), so no-cause cases share them (Fix F10, owner's
// choice A): development freezes "now" in windows 1 and 4, held-out in windows 2, 3 and 5. A span covers a window
// from the IST midnight before it opens to past its re-arm, so a case seed's own crossings stay inside it.
export const NO_CAUSE_SPANS = Object.freeze({
  development: Object.freeze([span(1, '2026-11-10T00:00:00', '2026-11-11T00:00:00'), span(4, '2026-12-01T00:00:00', '2026-12-04T00:00:00')]),
  held_out: Object.freeze([span(2, '2026-11-15T00:00:00', '2026-11-17T00:00:00'), span(3, '2026-11-26T00:00:00', '2026-11-29T00:00:00'),
    span(5, '2026-12-06T00:00:00', '2026-12-07T01:00:00')]),
});

// 4 no-cause, 2 per lookalike member, the outage included, and 1 each for the traffic drop and the bad deploy.
// One no-cause and one #670 case carry #664, the one decoy the world has.
export const DEVELOPMENT = Object.freeze([
  { id: 'dev-01', cause: null, window: 1 }, { id: 'dev-02', cause: null, window: 1 },
  { id: 'dev-03', cause: null, window: 4 }, { id: 'dev-04', cause: null, window: 4, decoy: 'refund_664' },
  { id: 'dev-05', cause: 'plugin_670' }, { id: 'dev-06', cause: 'plugin_670', decoy: 'refund_664' },
  { id: 'dev-07', cause: 'late_authorization' }, { id: 'dev-08', cause: 'late_authorization' },
  { id: 'dev-09', cause: 'webhook_disabled' }, { id: 'dev-10', cause: 'webhook_disabled' },
  { id: 'dev-11', cause: 'webhook_delayed' }, { id: 'dev-12', cause: 'webhook_delayed' },
  { id: 'dev-13', cause: 'upi_outage' }, { id: 'dev-14', cause: 'upi_outage' },
  { id: 'dev-15', cause: 'traffic_drop' }, { id: 'dev-16', cause: 'bad_deploy' },
].map(Object.freeze));
export const MAX_DRAWS = 40;

const draw = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const noCauseSpan = entry => NO_CAUSE_SPANS.development.find(s => s.window === entry.window);

// Attempt `attempt`'s case spec for `entry`, given the world's possible "now" hours. A cause starts anywhere the
// trigger can still fire; a decoy within its cause's range (DECOYS_FOR), or on a no-cause case 1 to 2 days before
// the span opens, so its records are all in by "now". `from` is where the trigger starts looking.
export function caseSpec(entry, attempt, nows) {
  const rng = seededRandom('e1-development', entry.id, attempt);
  const cause = entry.cause && { kind: entry.cause, starts_at: draw(rng, nows[0] - DAY, nows.at(-1) - 1) };
  const from = cause ? cause.starts_at : noCauseSpan(entry).from;
  const range = entry.decoy && DECOYS_FOR[entry.cause ?? 'none'][entry.decoy];
  const decoy = entry.decoy ? { kind: entry.decoy, starts_at: cause ? draw(rng, cause.starts_at + range[0], cause.starts_at + range[1])
    : draw(rng, from - 2 * DAY, from - DAY) } : null;
  return { seed: entry.id, cause, decoy, from };
}

// The case and its key at the first attempt that passes; `rejected` counts the attempts before it, with why.
export function drawCase(entry, { rows, nows }) {
  const reasons = [];
  for (let attempt = 0; attempt < MAX_DRAWS; attempt++) {
    const { from, ...spec } = caseSpec(entry, attempt, nows);
    try {
      let world = null;
      const check = counterfactualCheck(spec, { rows, from, build: s => { const built = buildCase(s); world ??= built; return built; } });
      if (!check.pass) { reasons.push(check.failures.join('+')); continue; }
      if (!entry.cause && check.now >= noCauseSpan(entry).to) { reasons.push('now_outside_span'); continue; }
      return { id: entry.id, attempt, rejected: reasons, spec: { ...spec, from }, key: answerKey(world, { case_id: entry.id, now: check.now }) };
    } catch (error) {
      // A case the world refuses (a decoy with no orders to take, a key with no evidence) is a rejected draw; any
      // other error is a bug, and drawing again would hide it.
      if (!/^(case|answer key): /.test(error.message)) throw error;
      reasons.push(error.message);
    }
  }
  requireThat(false, `development: ${entry.id} has no passing draw in ${MAX_DRAWS}: ${reasons.join('; ')}`);
}
