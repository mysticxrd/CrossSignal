// Ticket 22c (section 6 decision 1): the confusion table. Each scored run sets the grader's pass (the run log against
// its key) beside the watch's fixed (the stamp: resolved, uncertain, reopened, or not run). The two are separate
// judges, one from the key and one from the store's revenue after the fix, so where they disagree one of them is
// wrong: a failing run whose revenue came back is false reassurance, a passing run whose revenue fell again is a false
// alarm. A pure function of the runs; the scoreboard and a batch folder both feed it.
import { requireThat } from '../db/benchmark/contracts.mjs';

export const FIXED = Object.freeze(['resolved', 'uncertain', 'reopened', 'not_run']);

// A stamp's fixed as one of FIXED: every not_run(...) reason is one column.
export const fixedTier = fixed => (typeof fixed === 'string' && fixed.startsWith('not_run(') ? 'not_run' : fixed);

// One row from a run's events and its verdict, or null when the grader did not score it (a void or crashed log).
// gap_paise is the verifier's realised gap, null when there is no realised figure (a mismatch, or nothing proposed).
// A log that breaks cardinality is scored as a harness_error fail; its stamp is not read, as the grader does not.
export function runRow({ run, events, verdict }) {
  if (!verdict?.scored) return null;
  if (verdict.status === 'harness_error') return { run, pass: verdict.pass, fixed: 'not_run(harness_error)', gap_paise: null };
  const stamp = events.findLast(e => e.type === 'stamp') ?? null, verification = events.findLast(e => e.type === 'verification') ?? null;
  return { run, pass: verdict.pass, fixed: stamp?.fixed ?? null, gap_paise: verification?.realised?.gap_paise ?? null };
}

// The table over scored runs [{ run, pass, fixed, gap_paise }]. Agreement is over the runs the watch decided
// (resolved or reopened); the uncertain share is over the runs it watched (decided or uncertain).
export function confusionTable(runs) {
  const cells = { pass: Object.fromEntries(FIXED.map(f => [f, 0])), fail: Object.fromEntries(FIXED.map(f => [f, 0])) };
  const of = (side, tier) => runs.filter(r => (r.pass ? 'pass' : 'fail') === side && fixedTier(r.fixed) === tier).map(r => r.run);
  for (const r of runs) {
    const tier = fixedTier(r.fixed);
    requireThat(typeof r.pass === 'boolean' && FIXED.includes(tier), `confusionTable: run ${r.run} has pass ${r.pass} and fixed ${r.fixed}`);
    cells[r.pass ? 'pass' : 'fail'][tier] += 1;
  }
  const decided = cells.pass.resolved + cells.pass.reopened + cells.fail.resolved + cells.fail.reopened;
  const watched = decided + cells.pass.uncertain + cells.fail.uncertain;
  return {
    runs: runs.length, cells,
    agreement: { k: cells.pass.resolved + cells.fail.reopened, n: decided },
    uncertain: { k: cells.pass.uncertain + cells.fail.uncertain, n: watched },
    false_reassurance: of('fail', 'resolved'), false_alarm: of('pass', 'reopened'),
    pricing_vs_execution: runs.filter(r => r.gap_paise > 0).map(r => ({ run: r.run, gap_paise: r.gap_paise })),
  };
}

const share = ({ k, n }) => (n ? `${k}/${n} (${Math.round((100 * k) / n)}%)` : `${k}/0`);
const rupees = paise => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const list = names => (names.length ? names.join(', ') : 'none');

// One section per group (a method on the scoreboard, or the whole batch): the 2×4 cells and the named runs.
export function renderTable(title, t) {
  return [
    `## ${title}`, '',
    `${t.runs} scored runs. Agreement ${share(t.agreement)} of the runs the watch decided; uncertain ${share(t.uncertain)} of the runs it watched.`, '',
    `| grader | ${FIXED.join(' | ')} |`, `|---|${FIXED.map(() => '---:').join('|')}|`,
    ...['pass', 'fail'].map(side => `| ${side} | ${FIXED.map(f => t.cells[side][f]).join(' | ')} |`), '',
    `- False reassurance (fail, resolved): ${list(t.false_reassurance)}`,
    `- False alarm (pass, reopened): ${list(t.false_alarm)}`,
    `- Pricing vs execution (realised short of the price): ${list(t.pricing_vs_execution.map(p => `${p.run} ${rupees(p.gap_paise)}`))}`,
    '',
  ].join('\n');
}
