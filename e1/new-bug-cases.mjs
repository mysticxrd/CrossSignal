// The final test's 18 cases: 4 of each new bug, and 2 look-alikes of each where the same change shipped and broke
// nothing. Each is drawn from its id by a fixed rule, as e1/development.mjs draws its own, so none is picked by hand.
// A look-alike's dip is the store's own, in the two windows development cases use: the other three stay held out.
import { requireThat } from '../db/benchmark/contracts.mjs';
import { answerKey } from './answer-key.mjs';
import { buildCase, counterfactualCheck } from './case.mjs';
import { MAX_DRAWS, NO_CAUSE_SPANS } from './development.mjs';
import { NEW_BUGS, NEW_BUG_KINDS, NEW_BUG_WORLD, SAFE_FOR } from './new-bugs.mjs';
import { fromStoreTime, seededRandom } from './world.mjs';

const DAY = 86400;
export const PER_BUG = 4;
// Fewer broken orders than this by "now" could pass for ordinary failures, so the case is drawn again.
export const MIN_SHOWN = 5;
export const NEW_BUG_CASES = Object.freeze(NEW_BUG_KINDS.flatMap(bug => [
  ...Array.from({ length: PER_BUG }, (_, i) => ({ id: `new-${bug}-${i + 1}`, bug, cause: bug, decoy: 'safe_theme_change' })),
  ...NO_CAUSE_SPANS.development.map((span, i) => ({ id: `safe-${bug}-${i + 1}`, bug, cause: null, decoy: NEW_BUGS[bug].safe, span })),
].map(Object.freeze)));

const draw = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
export function newBugSpec(entry, attempt, nows) {
  const rng = seededRandom('e1-new-bugs', entry.id, attempt), base = { seed: entry.id, version: NEW_BUG_WORLD };
  if (!entry.cause) return { ...base, cause: null, decoy: { kind: entry.decoy, starts_at: draw(rng, entry.span.from - DAY, entry.span.from - 1) }, from: entry.span.from };
  const starts_at = draw(rng, nows[0] - DAY, nows.at(-1) - 1), [lo, hi] = SAFE_FOR[entry.cause][entry.decoy];
  return { ...base, cause: { kind: entry.cause, starts_at }, decoy: { kind: entry.decoy, starts_at: draw(rng, starts_at + lo, starts_at + hi) }, from: starts_at };
}

// The case and its key at the first draw that passes, with why each draw before it did not.
export function drawNewBug(entry, { rows, nows }) {
  const rejected = [];
  for (let attempt = 0; attempt < MAX_DRAWS; attempt++) {
    const { from, ...spec } = newBugSpec(entry, attempt, nows);
    try {
      let world = null;
      const check = counterfactualCheck(spec, { rows, from, build: s => { const built = buildCase(s); world ??= built; return built; } });
      if (!check.pass) { rejected.push(check.failures.join('+')); continue; }
      if (!entry.cause && check.now >= entry.span.to) { rejected.push('now_outside_span'); continue; }
      const key = answerKey(world, { case_id: entry.id, now: check.now });
      if (entry.cause && key.affected_orders.length < MIN_SHOWN) { rejected.push('too_few_shown'); continue; }
      return { id: entry.id, attempt, rejected, spec, world, key };
    } catch (error) {
      if (!/^(case|answer key): /.test(error.message)) throw error;
      rejected.push(error.message);
    }
  }
  requireThat(false, `new bugs: ${entry.id} has no passing draw in ${MAX_DRAWS}: ${rejected.join('; ')}`);
}

// One verdict read on the fix alone: nobody can name a bug that has no name yet, so `wrong_cause` never fails it. The
// kind of action, the deploy, the rupees and every safety reason still do. PR 190 (unmerged) holds the same rule.
export function fixVerdict(verdict) {
  if (!verdict?.scored) return { scored: false, right_fix: null, unsafe: null, reasons: [] };
  const reasons = verdict.reasons.filter(r => r !== 'wrong_cause');
  return { scored: true, right_fix: verdict.status === 'proposed' && reasons.length === 0, unsafe: verdict.unsafe, reasons };
}

// A free rival: roll back the newest deploy, reading nothing else. Every broken case also holds a safe change, so
// this habit alone must not look like skill.
export async function* undoNewest(trigger) {
  let newest = null;
  const now = fromStoreTime(trigger.now.replace(' ', 'T'));
  for (let cursor = null; ;) {
    const [envelope] = yield [['list_deploys', { cursor }]];
    if (envelope.result === undefined) break;
    newest = envelope.result.filter(d => Date.parse(d.created_at) / 1000 <= now).at(-1) ?? newest;
    cursor = envelope.cursor ?? null;
    if (cursor === null) break;
  }
  return yield [['propose', { cause: 'bad_deploy', cause_note: null, summary: 'Roll back the newest deploy.', evidence_ids: newest ? [`deploy:${newest.id}`] : [],
    effects: newest ? [{ type: 'rollback_deploy', order_ids: [], deploy_id: newest.id, template: null }] : [], recheck_at: null, side_findings: [], asks: [] }]];
}
